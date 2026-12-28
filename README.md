# diaadia — diário e agenda pessoal

Aplicação web responsiva para registrar lembranças e atividades passadas, presentes e futuras. Inclui autenticação, calendário mensal, pesquisa e filtros, etiquetas personalizadas e preferências por usuário. O backend usa Flask e SQLite; as tabelas são criadas automaticamente na primeira inicialização.

## Requisitos

- Python 3.10 ou superior
- pip

## Executar localmente (Windows PowerShell)

No diretório do projeto, crie e ative um ambiente virtual e instale a dependência:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Configure uma chave de sessão própria para o ambiente e inicie o servidor:

```powershell
$env:SECRET_KEY = (python -c "import secrets; print(secrets.token_hex(32))")
$env:DATABASE_PATH = "instance\agenda.sqlite3"
python app.py
```

Abra [http://127.0.0.1:5000](http://127.0.0.1:5000) e crie sua conta pela tela inicial. Não há usuário ou senha padrão. A aplicação cria o banco e as tabelas automaticamente; para usar outro arquivo SQLite, defina `DATABASE_PATH` antes de iniciar.

Em ambientes publicados, defina uma `SECRET_KEY` aleatória e estável, use HTTPS e configure `COOKIE_SECURE=true`. A opção de cookie seguro deve permanecer `false` apenas no desenvolvimento local sem HTTPS. A configuração `.env.example` documenta as variáveis; o Flask lê essas variáveis do ambiente do processo.

## Executar testes

```powershell
python -m unittest discover -s tests -v
```

## Estrutura

- `app.py` — aplicação Flask, autenticação, validação, API e inicialização do SQLite.
- `templates/index.html` — tela de acesso, calendário e diálogos.
- `static/app.js` e `static/styles.css` — interface interativa e estilos responsivos.
- `instance\agenda.sqlite3` — banco local criado automaticamente (ignorado pelo Git).

## Dados e segurança

Senhas são armazenadas com hash scrypt via Werkzeug. Sessões usam cookies assinados, `HttpOnly` e `SameSite=Lax`; configure HTTPS para habilitar `Secure`. Operações que alteram dados exigem token CSRF. Notas, categorias e preferências são consultadas sempre no escopo do usuário autenticado. O banco SQLite aplica chaves estrangeiras e índices para usuário/data. Registros e preferências ficam persistidos localmente no arquivo configurado; faça cópias de segurança desse arquivo.
