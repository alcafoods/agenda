FROM python:3.10-slim

WORKDIR /app

# Instalar dependências do sistema necessárias se houver compilação (embora Flask seja puro python)
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Criar diretório instance para o banco SQLite persistente
RUN mkdir -p instance

ENV PYTHONUNBUFFERED=1
ENV PORT=5000
ENV DATABASE_PATH=/app/instance/agenda.sqlite3

EXPOSE 5000

CMD ["python", "app.py"]
