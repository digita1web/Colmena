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

## Modo privado

Si prefieres ir paso a paso y con clics, sigue la [guía del modo privado](guia-modo-privado.md).

Con el modo privado encendido, tus datos personales no salen de tu equipo: antes de cada pedido al modelo, Colmena los cambia por marcas, y cuando vuelve la respuesta pone los valores reales antes de mostrarla o de ejecutar algo. Sirve igual con DeepSeek, con OpenRouter o con un modelo que corre en tu equipo. Se enciende con `"privacy": { "enabled": true }` en tu configuración, con `/privacidad` en la terminal, desde los ajustes de VS Code o con `COLMENA_PRIVACY=1`. Mientras está encendido ves 🛡️ en la barra.

Lo que cambia por marcas:

- Tu identidad: tu usuario, tu carpeta personal (pasa a ser una genérica, como `/home/usuario`, para que las rutas sigan funcionando), el nombre de tu equipo, tu nombre real y tu nombre y correo de git.
- Los términos que agregues en `terms`, como tu empresa o tus clientes.
- Lo que aparezca en lo que escribes, en los archivos y en las salidas de los comandos: correos, teléfonos, tarjetas, IBAN, direcciones IP, claves de API, tokens, llaves privadas y contraseñas escritas junto a su nombre.

El contexto del equipo deja de llevar la versión exacta del sistema, y se apagan la búsqueda web de DeepSeek, la subida de archivos y el aviso de versiones nuevas. Las imágenes no se mandan. Si algo falla al enmascarar, el pedido no sale. La misma información da siempre la misma marca, así que la caché de DeepSeek sigue funcionando y no sube el costo. Tu historial local guarda los valores reales.

### Esconder tu IP

Con el modo privado, el proveedor no recibe tus datos personales, pero sí ve la IP desde la que llega cada pedido. Para esconderla, haz que Colmena salga por otro equipo con `privacy.proxy` en tu configuración personal:

```json
{
  "privacy": {
    "enabled": true,
    "proxy": "socks5://127.0.0.1:9050"
  }
}
```

- Con Tor instalado y corriendo, `socks5://127.0.0.1:9050` (o `9150` con el navegador Tor) hace que el proveedor vea una salida de Tor. Colmena manda a Tor el nombre del servidor, no una dirección resuelta en tu equipo, así que la búsqueda DNS tampoco sale directo. Cada vez que abres Colmena usa un usuario SOCKS propio, y Tor la pone en circuitos aparte de tus otros programas.
- También sirve un proxy `http://` o `https://`, o un proxy SOCKS5 tuyo con usuario y contraseña en la dirección.
- Todo lo que Colmena conecta pasa por ahí: el modelo, los conectores y el diagnóstico. Si el proxy no responde, no sale nada: Colmena nunca manda un pedido directo por error.
- Solo tu configuración personal (o la variable `COLMENA_PRIVACY_PROXY`) elige el proxy. Un proyecto no puede, porque podría mandar tu tráfico a un servidor suyo.
- `colmena --doctor` muestra por qué IP sales y si es una salida de Tor.
- Los comandos que corre el agente (git, npm) no pasan por el proxy: son programas tuyos con su propia red.
- Los conectores que ya estaban conectados antes de encender el proxy siguen por su conexión hasta que reinicias Colmena.

Con un proxy, el proveedor ya no ve tu IP, pero tu cuenta sigue siendo tuya: la clave está a tu nombre. Con Tor, además, los pedidos van más lentos, y algunos proveedores bloquean las salidas de Tor. Con un modelo local no sale nada.

Lo que el modo privado no puede esconder:

- El proveedor sabe qué cuenta paga la clave. La IP se esconde con `privacy.proxy`, como se explica arriba, o con una VPN.
- El código de tu proyecto sí se manda, porque sin él el agente no puede trabajar. Se esconden tus datos personales y tus secretos, no la lógica.
- El modelo puede deducir cosas por el contexto: las marcas bajan mucho el riesgo, pero no lo eliminan.
- Los conectores reciben los valores reales, porque son servicios tuyos.
- Lo que ya se envió antes de encenderlo quedó enviado.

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
