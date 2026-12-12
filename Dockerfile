FROM python:3.12-slim
WORKDIR /app
COPY . /app
ENV PYTHONUNBUFFERED=1
ENV BARNATLAS_DB=/app/state/barnatlas.sqlite3
RUN mkdir -p /app/state
EXPOSE 8000
CMD ["python", "server.py", "--host", "0.0.0.0", "--port", "8000"]
