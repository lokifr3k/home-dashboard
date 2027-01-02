import { ArrowLeft, House as HouseIcon } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { DeviceIcon } from "./icons";
import type { Device, Entity, House, Hub } from "./types";

/** Calls the dashboard. A failure carries the server's own explanation. */
export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("The dashboard did not answer. Check that it is still running.");
  }
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof answer.detail === "string" ? answer.detail : "That did not work. Check what you typed.");
  return answer;
}

function Connect({ hub, onDone }: { hub: Hub; onDone: () => void }) {
  const [address, setAddress] = useState(hub.address ?? "homeassistant.local:8123");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await call("POST", "api/hub", { address, token });
      onDone();
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit}>
      <label>
        Home Assistant address
        <input value={address} onChange={(e) => setAddress(e.target.value)} required autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </label>
      <label>
        Access token
        <input type="password" value={token} onChange={(e) => setToken(e.target.value)} required autoComplete="off" />
      </label>
      <div>
        <strong>Where to get the token</strong>
        <ol>
          <li>In Home Assistant, click your name at the bottom left.</li>
          <li>Open the Security tab and scroll to Long-lived access tokens.</li>
          <li>Choose Create token, name it Dashboard, and copy it here.</li>
        </ol>
        <p>The token is saved only on the computer that runs this dashboard. Do not share it.</p>
      </div>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <button className="primary" disabled={busy}>{busy ? "Connecting" : "Connect"}</button>
    </form>
  );
}

function Choose({ house, onDone }: { house: House; onDone: () => void }) {
  const [entities, setEntities] = useState<Entity[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => {
    setProblem(null);
    call<Entity[]>("GET", "api/hub/entities").then(setEntities, (e: Error) => setProblem(e.message));
  };
  useEffect(load, []);

  const change = (entity: string, part: Partial<Entity>) =>
    setEntities((all) => all!.map((e) => (e.entity === entity ? { ...e, ...part } : e)));
  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const chosen = entities!.filter((e) => e.room).map(({ entity, room, light }) => ({ entity, room, light }));
      await call("PUT", "api/hub/devices", chosen);
      onDone();
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  };

  if (!entities)
    return problem ? (
      <>
        <p className="problem" role="alert">{problem}</p>
        <button className="plain" onClick={load}>Try again</button>
      </>
    ) : (
      <p>Reading your devices</p>
    );
  const count = entities.filter((e) => e.room).length;
  return (
    <>
      <p>
        {entities.length
          ? "Pick a room for each device you want on the plan. The rest stay hidden here and keep working in Home Assistant."
          : "Home Assistant has no lights, switches, fans or ACs yet."}
      </p>
      <ul className="picks">
        {entities.map((e) => (
          <li key={e.entity}>
            <DeviceIcon device={{ kind: e.light ? "light" : e.kind, look: null } as Device} size={20} />
            <span>
              {e.name}
              <small>{[e.area, e.available ? null : "not responding"].filter(Boolean).join(", ") || e.entity}</small>
            </span>
            <select aria-label={`Room for ${e.name}`} value={e.room ?? ""} onChange={(x) => change(e.entity, { room: x.target.value || null })}>
              <option value="">Hidden</option>
              {house.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            {e.kind === "switch" && e.room && (
              <label className="lamp">
                <input type="checkbox" checked={e.light} onChange={(x) => change(e.entity, { light: x.target.checked })} />
                This switch controls a light
              </label>
            )}
          </li>
        ))}
      </ul>
      <div className="save">
        {problem && <p className="problem" role="alert">{problem}</p>}
        <button className="primary" onClick={save} disabled={busy}>
          Show {count} {count === 1 ? "device" : "devices"}
        </button>
      </div>
    </>
  );
}

/** Inside Home Assistant: which page opens first, and the address for an icon on the phone. */
function FirstPage() {
  const [start, setStart] = useState<{ first: boolean; path: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = (method: string, body?: unknown) => {
    setBusy(true);
    setProblem(null);
    call<{ first: boolean; path: string }>(method, "api/start", body)
      .then(setStart, (e: Error) => setProblem(e.message))
      .finally(() => setBusy(false));
  };
  useEffect(() => ask("GET"), []);
  return (
    <section className="first-page">
      <h2>When Home Assistant opens</h2>
      {problem && <p className="problem" role="alert">{problem}</p>}
      {start && (
        <>
          <label className="lamp">
            <input type="checkbox" checked={start.first} disabled={busy} onChange={(e) => ask("PUT", { first: e.target.checked })} />
            Show Home 3D first, for everyone in the home
          </label>
          <p>A person who picked their own dashboard in their Home Assistant profile keeps seeing that one.</p>
          <h2>Icon on your iPhone</h2>
          <p>In the Shortcuts app, make a shortcut with the action Open URLs, use this address, and add it to the Home Screen.</p>
          <input readOnly aria-label="Address for the phone icon" value={`homeassistant://navigate${start.path}`} onFocus={(e) => e.target.select()} />
        </>
      )}
    </section>
  );
}

export function Setup({ house, hub, onClose, onPlan }: { house: House; hub: Hub; onClose: () => void; onPlan: () => void }) {
  const [editing, setEditing] = useState(false);
  const form = !hub.builtin && (hub.status === "none" || hub.status === "refused" || editing);
  const disconnect = async () => {
    try {
      await call("DELETE", "api/hub");
      onClose();
    } catch {
      // The banner already says that the dashboard is not answering.
    }
  };
  return (
    <div className="setup">
      <button className="back" onClick={onClose}><ArrowLeft size={18} aria-hidden />Back to the house</button>
      <button className="edit-plan" onClick={onPlan}><HouseIcon size={20} aria-hidden /><span>Draw your house<small>Add rooms, doors and windows</small></span></button>
      <h1>{form ? "Connect Home Assistant" : "Your devices"}</h1>
      {form ? <Connect hub={hub} onDone={() => setEditing(false)} /> : <Choose key={hub.status} house={house} onDone={onClose} />}
      {hub.builtin && hub.status === "connected" && <FirstPage />}
      {hub.status !== "none" && !hub.builtin && (
        <>
          <p>{hub.status === "connected" ? "Connected to" : "Not connected to"} {hub.address}</p>
          {!editing && <button className="plain" onClick={() => setEditing(true)}>Change address or token</button>}
          <br />
          <button className="plain" onClick={disconnect}>Disconnect and show the sample devices</button>
        </>
      )}
    </div>
  );
}
