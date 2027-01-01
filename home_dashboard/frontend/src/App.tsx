import { Box, Map, Maximize, Moon, Power, Settings, Sun, Sunset, Tag } from "lucide-react";
import { Component, useEffect, useMemo, useState, type ReactNode } from "react";
import { degrees } from "./labels";
import { Scene, type Insets } from "./scene/Scene";
import { PlanEditor } from "./PlanEditor";
import { Setup } from "./Setup";
import { RoomPanel, Sheet, stopHeight, type Stop } from "./Sheet";
import { clockHour, formatHour, sunHeight } from "./sky";
import { canRestore, powerButton, useDevices, useStore } from "./store";

/** Without 3D graphics the controls still work. */
class SceneGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <p className="notice">This browser can't show the 3D house. The controls still work.</p>;
  }
}

function useScreen() {
  const read = () => ({ width: window.innerWidth, height: window.innerHeight });
  const [screen, setScreen] = useState(read);
  useEffect(() => {
    const change = () => setScreen(read());
    window.addEventListener("resize", change);
    return () => window.removeEventListener("resize", change);
  }, []);
  return screen;
}

/** The sky button, and the slider that shows the house at another time of day. */
function TimeOfDay() {
  const picked = useStore((s) => s.hour);
  const [open, setOpen] = useState(false);
  const hour = picked ?? clockHour();
  const sun = sunHeight(hour);
  const Icon = Math.abs(sun) < 0.2 ? Sunset : sun > 0 ? Sun : Moon;
  return (
    <div className="time" data-open={open}>
      <button className="round light" aria-expanded={open} aria-label="Time of day" title="Time of day" onClick={() => setOpen(!open)}>
        <Icon size={20} aria-hidden />
      </button>
      {open && (
        <div className="time-bar">
          <output>{formatHour(hour)}</output>
          <input type="range" min={0} max={23.9} step={0.1} value={hour} aria-label="Show the house at" onChange={(e) => useStore.setState({ hour: Number(e.target.value) })} />
          <button disabled={picked === null} onClick={() => useStore.setState({ hour: null })}>Now</button>
        </div>
      )}
    </div>
  );
}

export function App() {
  const house = useStore((s) => s.house);
  const hub = useStore((s) => s.hub);
  const connected = useStore((s) => s.connected);
  const error = useStore((s) => s.error);
  const view = useStore((s) => s.view);
  const acOpen = useStore((s) => s.acOpen);
  const setView = useStore((s) => s.setView);
  const names = useStore((s) => s.names);
  const showNames = useStore((s) => s.showNames);
  const devices = useDevices();
  const screen = useScreen();
  const wide = screen.width >= 860;
  const [stop, setStop] = useState<Stop>("half");
  const [setup, setSetup] = useState(false);
  const [drawing, setDrawing] = useState(false);

  useEffect(() => {
    setStop((s) => (acOpen ? "tall" : s === "low" ? s : "half"));
  }, [acOpen]);
  const showSetup = (show: boolean) => {
    setSetup(show);
    setStop(show ? "full" : "half");
  };

  const covered = wide ? 0 : stopHeight(stop === "full" ? "half" : stop, screen.height);
  const insets: Insets = useMemo(
    () => (wide ? { top: 84, right: 424, bottom: 76 } : { top: 84, right: 0, bottom: covered + 58 }),
    [wide, covered],
  );

  if (!house) return <p className="notice full">{connected ? "Loading the house" : "Connecting to the dashboard"}</p>;

  const sample = devices.some((d) => d.driver === "simulated");
  const lights = devices.filter((d) => d.kind === "light" && d.available);
  const lit = lights.filter((d) => d.state.on).length;
  const cooling = devices.find((d) => d.kind === "ac" && d.available && d.state.on);
  return (
    <div className="app" data-wide={wide}>
      <div className="stars" aria-hidden />
      <main>
        <SceneGuard>
          <Scene house={house} devices={devices} view={view} insets={insets} />
        </SceneGuard>
      </main>
      <header>
        <div>
          <h1>{sample ? house.name : "Home"}</h1>
          <p>
            <i data-lit={lit > 0} />
            {lit ? <><b>{lit} of {lights.length}</b> lights on</> : "No lights on"}
            {cooling?.kind === "ac" && cooling.state.temperature !== null && `, AC ${degrees(cooling.state.temperature)}`}
          </p>
        </div>
        <button className="round" aria-label="Settings" title="Settings" onClick={() => showSetup(!setup)}><Settings size={20} aria-hidden /></button>
        <button
          className="round master"
          data-on={lit > 0}
          disabled={!lit && !canRestore()}
          aria-label={lit ? "Turn off all lights" : "Turn the same lights back on"}
          title={lit ? "Turn off all lights" : "Turn the same lights back on"}
          onClick={() => powerButton(devices)}
        >
          <Power size={22} aria-hidden />
        </button>
      </header>
      <div className="tools" style={{ bottom: wide ? 16 : covered + 12 }}>
        <TimeOfDay />
        {view.kind !== "room" && (
          <button className="round names" aria-pressed={names} aria-label="Room names" title={names ? "Hide room names" : "Show room names"} onClick={() => showNames(!names)}><Tag size={19} aria-hidden /></button>
        )}
        <button className="round" aria-label={view.kind === "plan" ? "3D view" : "View from above"} title={view.kind === "plan" ? "3D view" : "View from above"} onClick={() => setView({ kind: view.kind === "plan" ? "house" : "plan" })}>
          {view.kind === "plan" ? <Box size={20} aria-hidden /> : <Map size={20} aria-hidden />}
        </button>
        <button className="round" aria-label="Whole house" title="Whole house" onClick={() => setView({ kind: "house" })}><Maximize size={19} aria-hidden /></button>
      </div>
      <Sheet wide={wide} stop={stop} onStop={setStop} screen={screen.height}>
        {setup ? (
          <div className="scroll"><Setup house={house} hub={hub} onClose={() => showSetup(false)} onPlan={() => setDrawing(true)} /></div>
        ) : (
          <>
            {!acOpen && (sample || !devices.length) && (
              <div className="note">
                <p>{sample ? "These are sample devices." : "No devices are on the plan yet."}</p>
                <button onClick={() => showSetup(true)}>{hub.status === "none" ? "Connect Home Assistant" : "Choose devices"}</button>
              </div>
            )}
            <RoomPanel house={house} devices={devices} open={view.kind === "room" ? view.id : null} />
          </>
        )}
      </Sheet>
      {drawing && <PlanEditor onClose={() => { setDrawing(false); showSetup(false); }} />}
      <div className="messages" role="status">
        {!connected && <p>Lost contact with the dashboard. Trying again.</p>}
        {connected && hub.status === "unreachable" && <p>Home Assistant can't be reached. Trying again.</p>}
        {connected && hub.status === "refused" && <p>Home Assistant no longer accepts the token. Open Settings to enter a new one.</p>}
        {connected && error && <p>{error}</p>}
      </div>
    </div>
  );
}
