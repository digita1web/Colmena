# Cómo publicar una versión de Colmena

Publicar es crear una versión ("release") en GitHub. El flujo `.github/workflows/release.yml` comprueba el código, corre las pruebas, deja el comando de la terminal en espera de aprobación en npm (`@digita1web/colmena`) publica la extensión en el Marketplace de VS Code y en Open VSX, y adjunta el `.vsix` a la versión de GitHub. Ninguna tienda usa claves guardadas: todas confían en el flujo de GitHub ("Trusted Publishing"). Una tienda que todavía no está configurada se salta con un aviso y las demás siguen.

## Lo que se hace una sola vez

Las cuentas son estas, con estos nombres:

| Dónde                  | Nombre                 | Qué guardar en GitHub                              |
| ---------------------- | ---------------------- | -------------------------------------------------- |
| npm                    | usuario `digita1web`   | nada: el flujo usa Trusted Publishing (ver abajo)  |
| Marketplace de VS Code | publisher `digita1web` | variable `MARKETPLACE_TRUSTED_PUBLISHING` = `true` |
| Open VSX               | namespace `digita1web` | variable `OPENVSX_TRUSTED_PUBLISHING` = `true`     |

Las variables se crean en https://github.com/digita1web/Colmena/settings/variables/actions (pestaña **Variables**, no **Secrets**): no son secretas, solo le avisan al flujo que esa tienda ya está configurada. Si alguna vez hiciera falta un secreto, se guarda en la pestaña **Secrets** y nunca se pega en un chat ni en el código.

### npm: publicación con aprobación

El paquete `@digita1web/colmena` existe en npm desde la versión 0.9.0 (25 de diciembre de 2026). En https://www.npmjs.com/package/@digita1web/colmena/access, la sección **Trusted Publisher** confía en el flujo `release.yml` del repositorio `digita1web/Colmena` (GitHub Actions, sin entorno) y solo le permite `npm stage publish`: el flujo deja cada versión en espera, firmada con su procedencia, y no la publica por su cuenta. **Publishing access** está en "Require two-factor authentication and disallow bypass 2fa tokens". No hace falta ningún secreto en GitHub: el flujo se identifica con OIDC.

Así, una versión nueva solo sale cuando un mantenedor la aprueba en npmjs.com con su código de 2FA. Aunque alguien se metiera en el repositorio o en el flujo, no podría publicar sin ese teléfono.

La primera vez (0.9.0) se publicó con un token temporal, que después se borró de GitHub y se revocó en npm.

### Marketplace de VS Code

Desde el 1 de diciembre de 2026 Azure DevOps ya no da tokens globales, así que el Marketplace solo se publica desde GitHub con Trusted Publishing:

1. En https://marketplace.visualstudio.com/manage/publishers/digita1web abre la pestaña **Trusted Publishing** y elige **Create** (o **New**).
2. Llena: dueño del repositorio `digita1web`, repositorio `Colmena`, archivo del flujo `release.yml` y el entorno vacío. Guarda.
3. En GitHub crea la variable `MARKETPLACE_TRUSTED_PUBLISHING` con el valor `true`.

El flujo publica con `vsce publish --oidc` desde un trabajo aparte que solo descarga la extensión ya armada, así ninguna dependencia instalada durante la compilación puede pedir la identidad de publicación.

### Open VSX

1. Entra a https://open-vsx.org con tu cuenta de GitHub y firma el **Publisher Agreement** de la Eclipse Foundation (te pide una cuenta de Eclipse, que es gratis).
2. Crea el namespace `digita1web` y reclama su propiedad con un issue en https://github.com/EclipseFdn/open-vsx.org (se aprobó el 26 de diciembre de 2026).
3. El trusted publisher se registra por extensión, y la extensión tiene que existir: la primera versión se publica una sola vez con un token de acceso, desde la terminal propia (`read -s OVSX_PAT; export OVSX_PAT; npx ovsx@1.4.0 publish colmena-<versión>.vsix`). Después se borra el token.
4. En **Settings → Trusted Publishers** registra la extensión `colmena` con GitHub Actions, organización `digita1web`, repositorio `Colmena`, flujo `release.yml` y sin entorno.
5. En GitHub crea la variable `OPENVSX_TRUSTED_PUBLISHING` con el valor `true`. No guardes un secreto `OVSX_PAT`: le ganaría al trusted publishing.

Estado: hecho. La 0.9.2 se subió a mano el 26 de diciembre de 2026; desde la 0.9.3 publica el flujo, y la 0.9.4 salió por el mismo camino ese mismo día. Antes de cada versión hay que armar el paquete con `node scripts/pack-cli.mjs`, instalar el `.tgz` en una carpeta aparte y correr el `colmena` instalado: la 0.9.4 salió a npm sin el comprobador de TypeScript porque ese paso se saltó, y la 0.9.5 lo corrige.

El flujo publica con `ovsx publish --trusted-publishing`.

## Antes de implementar

Ninguna función nueva se empieza escribiendo código. Primero se estudia cómo la resuelven los proyectos de código abierto que ya la tienen y que mucha gente usa, por ejemplo Claude Code, Codex, Gemini CLI, sandbox-runtime de Anthropic, Cline o Aider, según el tema. Es obligatorio. En la 0.9.6, el aislamiento de macOS salió con huecos que sandbox-runtime ya tenía resueltos: nombres en mayúsculas, carpetas peligrosas en subcarpetas y repositorios git anidados. Se encontraron recién después de publicar.

La investigación se hace sobre el código de esos proyectos, no solo sobre su documentación, porque los casos difíciles suelen estar en el código y en sus comentarios. Se miran dos o tres proyectos y se anota:

- qué protege o resuelve cada uno, y cómo;
- los casos borde que cubren y por qué;
- lo que admiten que no resuelven;
- qué se toma de cada uno y con qué licencia; si se adapta código, se cita en `NOTICE`.

Todo eso queda escrito en `docs/investigacion/<función>.md` antes de implementar. Después, el diseño de Colmena se compara contra cada caso borde de la lista, y cada uno queda resuelto, probado o anotado como límite en la documentación. El commit cita la investigación.

## Probar un arreglo antes de publicarlo

Las correcciones pequeñas no necesitan una versión para probarse. Se compila la extensión desde el código y se instala en el VS Code propio:

```bash
npm run build:vscode
code --install-extension packages/vscode-ide-companion/colmena-<versión>.vsix --force
```

Después, en VS Code, "Developer: Reload Window". El `.vsix` lleva el número de la versión publicada; el Marketplace lo reemplaza con la siguiente versión. Para la terminal, `npm run build` deja el comando `colmena` apuntando al código local.

Los arreglos probados se juntan y salen en una versión de parche (0.9.3, 0.9.4…), por ejemplo una por semana. La tienda no permite otra forma: cada cambio para los usuarios llega como versión.

## Cada versión

Antes de publicar, todo tiene que describir lo que trae la versión. Es obligatorio en cada lanzamiento: las tiendas muestran la ficha de la versión publicada, y lo que no se actualiza antes queda viejo hasta la siguiente. Revisa uno por uno:

- `CHANGELOG.md`, con la fecha de la versión y el formato de abajo.
- `README.md` y su copia en la skill `colmena-self-refer` (`packages/core/templates/skills/bundled/colmena-self-refer/references/`).
- La ficha de npm: `packages/cli/README.npm.md`.
- La ficha del Marketplace y de Open VSX: `packages/vscode-ide-companion/README.md`, la descripción de `package.nls.json` y `package.nls.es.json`, y las palabras clave de su `package.json`.
- La página web `site/index.html`: tarjetas de funciones, número de versión y JSON-LD.
- `docs/`, en español y en inglés: la guía rápida, la configuración, los permisos, la calidad y la guía propia de cada función nueva, con sus copias en la skill `colmena-self-refer`.
- La hoja de ruta (`docs/hoja-de-ruta.md`): qué salió y qué sigue.

### Formato del CHANGELOG

Cada versión sigue el orden de las notas de OpenCode, para que quien actualiza vea primero lo importante y después el detalle. Solo van las secciones que tengan algo:

- `### Destacado`: tres o cuatro novedades, cada una con su nombre en negrita y una frase.
- `### Notas para actualizar`: lo que cambia para quien ya usa Colmena, como un comportamiento distinto, una opción nueva que hay que poner o algo que se quitó.
- `### Mejoras` y `### Correcciones`. Si una versión toca mucho el núcleo y VS Code por separado, van dentro de `### Núcleo` y `### VS Code` como `#### Mejoras` y `#### Correcciones`.
- `### Seguridad`, cuando la hay, aparte de las correcciones.
- `### Documentación y web`, si cambió algo que se lee.
- `### Créditos`: de qué proyectos se tomó cada pieza y qué revisiones pasó.

Cada punto dice qué cambia para quien usa Colmena, no cómo está hecho por dentro. No se usa una sección de "limpieza": lo que mejora para el usuario va en Mejoras y el resto no se anota.

1. Sube el número de versión en los cuatro `package.json` (el de la raíz, `packages/cli`, `packages/core` y `packages/vscode-ide-companion`), en el lockfile, en el README y en la página `site/index.html` (los enlaces de descarga y el JSON-LD), y escribe sus cambios en `CHANGELOG.md`.
2. Haz commit y súbelo, y espera a que el CI quede en verde. Una subida normal solo prueba en Linux; antes de una versión, lanza el CI a mano desde https://github.com/digita1web/Colmena/actions/workflows/ci.yml (botón **Run workflow**, rama `main`), que prueba en Linux, Windows y macOS. El flujo de la versión vuelve a probar en Windows y macOS y no publica nada si alguno falla.
3. En https://github.com/digita1web/Colmena/releases/new crea la versión: etiqueta `v0.9.8` (con la `v` y el mismo número de los `package.json`), título `Colmena 0.9.8` y, como descripción, la sección de esa versión del `CHANGELOG.md`. Elige **Publish release**.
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

El script arma el paquete en `packages/cli/dist` y falla si le falta algo que una instalación necesita. Con `cd packages/cli/dist && npm pack` se obtiene el `.tgz` exacto que se publicaría, que se puede instalar con `npm install -g ./digita1web-colmena-0.9.8.tgz`.

## La página web

La página vive en `site/` y se publica sola en https://digita1web.github.io/Colmena/ cada vez que algo de esa carpeta cambia en `main` (flujo `.github/workflows/pages.yml`). Mientras el paquete no esté en npm, la página instala el comando desde el archivo `.tgz` adjunto al release, que se arma con `node scripts/pack-cli.mjs` y `cd packages/cli/dist && npm pack`, y se sube con `gh release upload vX.Y.Z digita1web-colmena-X.Y.Z.tgz`.
