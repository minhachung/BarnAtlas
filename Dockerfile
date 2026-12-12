FROM python:3.12-slim
WORKDIR /app
COPY . /app
ENV PYTHONUNBUFFERED=1
ENV BARNATLAS_DB=/app/state/barnatlas.sqlite3
# Bake every named US rink into the image, so a host without a disk still starts with the full map.
RUN mkdir -p /app/state && python scripts/import_qlever.py --from-cache
EXPOSE 8000
# The port comes from $PORT when the host sets one (Render does), otherwise 8000.
CMD ["python", "server.py", "--host", "0.0.0.0"]
