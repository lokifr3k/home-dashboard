FROM python:3.13-alpine
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --only-binary :all: -r requirements.txt
COPY run.py .
COPY backend backend
COPY web web
CMD ["python", "-u", "run.py"]
