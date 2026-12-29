# Privacidad

Vigente desde el 29 de diciembre de 2026.

Esta página cuenta qué pasa con tus datos cuando usas Colmena: el comando `colmena`, la extensión de VS Code y la página web. En corto: Colmena no tiene servidores, no tiene cuentas y no envía reportes de uso. Nadie del proyecto recibe tu código, tus mensajes ni tus claves.

## Adónde van tus datos

Colmena corre en tu equipo. Solo manda datos afuera en estos casos, y siempre al servicio que corresponde, nunca a nosotros:

- Al proveedor del modelo que configuraste. Es DeepSeek por defecto, u OpenRouter u otro compatible si cambias `BASE_URL`. Cada petición lleva lo que escribes, los fragmentos de archivos que el agente lee, la salida de los comandos que corre y las imágenes o archivos que adjuntas. Sin eso el modelo no puede trabajar.
- A la búsqueda web y la Files API de DeepSeek, cuando el agente busca en la web o le pasas un archivo o una imagen. Solo pasa con `BASE_URL` en DeepSeek.
- A los conectores MCP que tú agregas, como GitHub, Supabase o Notion. Cada uno recibe lo que el agente le pide a ese servicio.
- A npm. El comando instalado desde npm pregunta al registro de npm si hay una versión nueva. La extensión de VS Code baja de ahí la biblioteca de imágenes `sharp` cuando le hace falta. npm ve tu IP, como en cualquier descarga.
- A lo que tú ejecutes. Los comandos, hooks y scripts de notificación que corre el agente pueden conectarse a donde estén programados para hacerlo, dentro de lo que permitan el aislamiento y tus permisos.

## Lo que queda en tu equipo

Todo esto vive en la carpeta `~/.colmena` y se borra con ella, salvo las credenciales que quedan en el llavero del sistema:

- `settings.json`, con tu configuración y tu clave de la API.
- Las conversaciones, en `projects/`, y el historial de lo que escribiste, en `history.jsonl`.
- Los informes de calidad, en `projects/<proyecto>/reports/`, salvo que elijas guardarlos dentro del proyecto.
- Las credenciales de los conectores. Se guardan en el llavero del sistema y, si no hay, en `mcp-auth`, un archivo que solo tu usuario puede leer.
- Archivos pequeños de estado, como `files-api-cache.json` y `update-check.json`.

Tu clave de la API solo se manda al proveedor que configuraste. El aislamiento esconde tus claves de los comandos que corre el agente.

## Lo que Colmena no hace

- No envía reportes de uso, de errores ni de rendimiento. La opción `telemetryEnabled` existe solo para que las configuraciones viejas sigan siendo válidas, y no tiene efecto.
- No tiene cuentas, ni cookies, ni identificadores de tu equipo.
- No vende datos ni los usa para entrenar modelos, porque no los recibe.

## Tu proveedor de modelos

Lo que mandas al modelo queda bajo la política de privacidad de tu proveedor, no bajo esta. Léela antes de elegirlo, sobre todo si trabajas con código de otros o con datos personales.

- DeepSeek: según su [política de privacidad](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html), guarda y procesa los datos en la República Popular China. Puede usarlos para mejorar sus servicios, y ofrece cómo oponerse.
- OpenRouter: [política de privacidad](https://openrouter.ai/privacy). OpenRouter manda tu petición al proveedor del modelo que eliges, y ese proveedor tiene su propia política.
- Otro proveedor compatible: el que configures, con su política.

Algunos proveedores usan lo que les mandas para entrenar sus modelos, salvo que te opongas. Si tu código no puede salir de tu equipo, usa un modelo local con un `BASE_URL` compatible.

## Las tiendas y la web

npm, el Marketplace de VS Code y Open VSX tienen sus propias políticas. VS Code tiene su propia telemetría, que es de Microsoft y se configura en VS Code.

La página https://digita1web.github.io/Colmena/ es estática y está alojada en GitHub Pages. No usa cookies ni analítica. GitHub registra las visitas como cualquier servidor, y las fuentes se cargan desde Google Fonts, así que GitHub y Google ven tu IP.

## Borrar tus datos

Para borrar lo que Colmena guardó, borra la carpeta `~/.colmena`. Si un proyecto tiene una carpeta `.colmena`, bórrala también. Las credenciales de los conectores se borran antes desde `/mcp` o desde los ajustes de VS Code, o a mano en el llavero del sistema. Si quieres borrar lo que mandaste a tu proveedor de modelos, pídeselo a él según su política.

## Cambios

Si Colmena empieza a manejar datos de otra forma, esta página cambia antes, en la misma versión, y el cambio queda anotado en el `CHANGELOG.md`. La fecha de arriba dice cuándo cambió por última vez, y el historial del repositorio guarda todas las versiones.

## Contacto

Para preguntas, abre un issue en https://github.com/digita1web/Colmena/issues. No pegues claves ni datos personales en un issue, porque es público.

Ver también los [términos de uso](terminos.md).
