# Executar com Docker Compose (recomendado)

Para subir a aplicação no seu Docker Desktop usando Docker Compose, siga os passos abaixo:

1. Certifique-se de que o **Docker Desktop** está aberto e rodando no seu computador.
2. Abra o terminal (PowerShell ou CMD) na pasta do projeto `Agenda`.
3. Execute o comando para construir e iniciar o container em segundo plano:
   ```powershell
   docker compose up -d --build
   ```
4. Pronto! O sistema estará rodando e acessível em:
   👉 **http://localhost:5000**

## Outros comandos úteis

- **Ver logs em tempo real:**
  ```powershell
  docker compose logs -f
  ```
- **Parar a aplicação:**
  ```powershell
  docker compose down
  ```
- **Reiniciar a aplicação:**
  ```powershell
  docker compose restart
  ```

---

## Executando apenas com Docker (sem Compose)

Se preferir rodar direto com o comando `docker`:

1. Construir a imagem:
   ```powershell
   docker build -t agenda-app .
   ```
2. Executar o container (mapeando a porta 5000 e criando um volume para persistir o banco SQLite):
   ```powershell
   docker run -d -p 5000:5000 --name agenda-container -v agenda_instance:/app/instance agenda-app
   ```
3. Acesse em **http://localhost:5000**.
4. Para parar:
   ```powershell
   docker stop agenda-container
   docker rm agenda-container
   ```
