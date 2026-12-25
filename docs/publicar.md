# Cómo publicar una versión de Colmena

Publicar es crear una versión ("release") en GitHub. El flujo `.github/workflows/release.yml` comprueba el código, corre las pruebas y publica el comando de la terminal en npm como `@digita1web/colmena` y la extensión en el Marketplace de VS Code y en Open VSX. Si falta la clave de una tienda, esa tienda se salta con un aviso y las demás siguen.

## Lo que se hace una sola vez

Las cuentas son estas, con estos nombres:

| Dónde | Nombre | Qué guardar en GitHub |
|---|---|---|
| npm | usuario `digita1web` | nada: el flujo usa Trusted Publishing (ver abajo) |
| Marketplace de VS Code | publisher `digita1web` | secreto `VSCE_PAT` |
| Open VSX | namespace `digita1web` (lo crea el flujo) | secreto `OVSX_PAT` |

Los secretos se guardan en https://github.com/digita1web/Colmena/settings/secrets/actions. Nunca se pegan en un chat ni en el código.

### npm: publicación con aprobación

El paquete `@digita1web/colmena` existe en npm desde la versión 0.9.0 (25 de diciembre de 2026). En https://www.npmjs.com/package/@digita1web/colmena/access, la sección **Trusted Publisher** confía en el flujo `release.yml` del repositorio `digita1web/Colmena` (GitHub Actions, sin entorno) y solo le permite `npm stage publish`: el flujo deja cada versión en espera, firmada con su procedencia, y no la publica por su cuenta. **Publishing access** está en "Require two-factor authentication and disallow bypass 2fa tokens". No hace falta ningún secreto en GitHub: el flujo se identifica con OIDC.

Así, una versión nueva solo sale cuando un mantenedor la aprueba en npmjs.com con su código de 2FA. Aunque alguien se metiera en el repositorio o en el flujo, no podría publicar sin ese teléfono.

La primera vez (0.9.0) se publicó con un token temporal, que después se borró de GitHub y se revocó en npm.

## Cada versión

1. Sube el número de versión en los cuatro `package.json` (el de la raíz, `packages/cli`, `packages/core` y `packages/vscode-ide-companion`), en el lockfile, en el README y en la página `site/index.html` (los enlaces de descarga y el JSON-LD), y escribe sus cambios en `CHANGELOG.md`.
2. Haz commit y súbelo, y espera a que el CI quede en verde.
3. En https://github.com/digita1web/Colmena/releases/new crea la versión: etiqueta `v0.9.0` (con la `v` y el mismo número de los `package.json`), título `Colmena 0.9.0` y, como descripción, la sección de esa versión del `CHANGELOG.md`. Elige **Publish release**.
4. Sigue el flujo en https://github.com/digita1web/Colmena/actions. Si la etiqueta no coincide con los `package.json`, se detiene antes de publicar nada.
5. Cuando el flujo termine, entra a https://www.npmjs.com/package/@digita1web/colmena con la cuenta `digita1web`, busca la versión en espera ("staged") y apruébala con tu código de 2FA. Recién entonces se puede instalar. También se puede aprobar desde una terminal con sesión iniciada: `npm stage list @digita1web/colmena` y `npm stage approve <id>`.

Para comprobar que salió bien:

```bash
npm view @digita1web/colmena version
npm install -g @digita1web/colmena
colmena --version
```

La extensión aparece en el Marketplace como `digita1web.colmena` y en https://open-vsx.org/extension/digita1web/colmena.

## Probar el paquete sin publicarlo

```bash
npm run build
node scripts/pack-cli.mjs
```

El script arma el paquete en `packages/cli/dist` y falla si le falta algo que una instalación necesita. Con `cd packages/cli/dist && npm pack` se obtiene el `.tgz` exacto que se publicaría, que se puede instalar con `npm install -g ./digita1web-colmena-0.9.0.tgz`.

## La página web

La página vive en `site/` y se publica sola en https://digita1web.github.io/Colmena/ cada vez que algo de esa carpeta cambia en `main` (flujo `.github/workflows/pages.yml`). Mientras el paquete no esté en npm, la página instala el comando desde el archivo `.tgz` adjunto al release, que se arma con `node scripts/pack-cli.mjs` y `cd packages/cli/dist && npm pack`, y se sube con `gh release upload vX.Y.Z digita1web-colmena-X.Y.Z.tgz`.
