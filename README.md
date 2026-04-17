## Startup:

1. Instale as dependências:
``` bash
npm install
```

2. Crie o arquivo `.env` (opcional no primeiro start):
``` env
# /.env
GRUPO_PERMITIDO='120363403856289280@g.us'
AUTH_DIR='./auth_info'
```

> Caso o arquivo `.env` não seja criado, será exibida uma lista de grupos disponíveis após conectar o WhatsApp, neste momento deverá ser criado o arquivo com, pelo menos, `GRUPO_PERMITIDO` definido.

3. Rode o bot:
``` bash
npm start
```