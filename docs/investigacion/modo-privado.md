# Modo privado

Fecha: 1 de enero de 2027. Para después del congelamiento de la 0.9.8.

Quiero que, con el modo privado encendido, ni el proveedor del modelo ni el modelo sepan quién usa Colmena ni en qué equipo, y que funcione igual con un modelo en la nube o uno local. Antes de diseñarlo revisé qué manda Colmena hoy y cómo lo resuelven los proyectos de seguridad que ya lo hacen.

## Qué manda Colmena hoy

En cada pedido, además de lo que escribe el usuario, va el contexto del equipo que arma `getRuntimeContext` en `prompt.ts`: la carpeta del proyecto y la carpeta personal (`/home/<usuario>`, que delata el usuario), el sistema operativo con su versión exacta (`os.type()`, `os.release()`, `os.arch()`), la shell y las versiones de las herramientas. Después van los archivos que lee el agente y las salidas de los comandos, que pueden traer nombres, correos (un `git log` trae el nombre y el correo de cada autor), claves, IP y rutas con el usuario. Aparte hay conexiones que no son el pedido al modelo: la búsqueda web y la Files API de DeepSeek, el aviso de versiones de npm y los conectores.

## Lo que hacen otros

Lumo Code, el agente de Proton (GPL-3.0, así que tomo el diseño y no el código), tiene un "privacy guard". Con `lumo --privacy` o `/privacy on`, cambia en el equipo cada dato personal por una marca como `<EMAIL_ADDRESS_1>`, siempre la misma para el mismo valor dentro de la sesión, antes de que el pedido salga a cualquier modelo. Cuando vuelven la respuesta o una llamada a herramienta, pone los valores reales, así el usuario ve el texto real y las ediciones y comandos usan los valores reales. Reconoce correos, teléfonos, tarjetas (con Luhn), IBAN, IP v4 y v6, claves privadas, JWT, claves de AWS, GitHub, GitLab, Slack, Stripe, Google, Hugging Face, npm y OpenAI, la contraseña dentro de una URL, tokens Bearer y valores puestos bajo nombres de secretos (`password = "…"`). El usuario agrega su propia lista de términos (su nombre, su calle). El interruptor se recuerda; un proyecto puede encenderlo pero no apagarlo; si la configuración no se puede leer, arranca encendido con un aviso. Dice que lo ya enviado queda enviado.

`ulrikson/redact` (MIT, TypeScript) es un proxy local que toma la idea de Lumo Code. Su aporte clave: la marca es un HMAC del valor con una clave propia (`<EMAIL_ADDRESS_3fa9c1d2e0>`), así que el mismo valor da la misma marca en cada pedido y después de reiniciar. Eso importa para Colmena, porque DeepSeek cobra menos lo que ya tiene en caché: si las marcas cambiaran entre pedidos, la caché se rompería y cada pedido costaría más. No guarda nada en disco: los valores a devolver salen del propio pedido. Recorre el JSON del pedido sabiendo qué campos son texto libre y cuáles son identificadores que el proveedor exige intactos (`id`, `role`, `tool_call_id`), lee como JSON los argumentos de las llamadas a herramientas para que un escape no esconda un valor, y no manda nada si el enmascarado falla. Sus reglas distinguen un secreto de una variable o una ruta para no enmascarar de más.

`daslabhq/pii-proxy` (MIT) cambia los datos por valores falsos creíbles en vez de marcas, con un mapa biyectivo para devolverlos. El modelo lee mejor texto natural, pero un valor falso puede chocar con uno real del proyecto. Prefiero las marcas.

`openai/privacy-filter` (Apache-2.0) es un modelo chico que encuentra nombres de personas, lugares y organizaciones, que las expresiones regulares no ven. Lumo Code lo usa en su modo avanzado. Microsoft Presidio y LLM Guard (MIT) hacen lo mismo en Python con una bóveda de equivalencias; sirven de referencia, pero no los puedo usar dentro de Colmena sin Python.

Todos admiten el mismo límite: cambiar los datos por marcas baja el riesgo, no lo elimina. El modelo puede deducir cosas del contexto, y el código mismo no se enmascara, porque sin él el agente no puede trabajar.

## Diseño para Colmena

El enmascarado va en un solo punto: justo antes de mandar cada pedido al modelo (`openai-client`), por donde pasan el agente, los subagentes, la compactación y los títulos. Así nada se escapa por un camino aparte, y vale igual para la nube y para un modelo local.

- Marcas con HMAC, como `redact`, con una clave aleatoria guardada en `~/.colmena` con permisos `0600`. Se reutilizan sus reglas, con el crédito en NOTICE, junto con las de `secret-scan.ts`.
- La identidad se agrega sola a la lista: el usuario del sistema, la carpeta personal, el nombre del equipo, el nombre real del usuario (GECOS), y el `user.name` y `user.email` de git. El usuario suma lo que quiera (su empresa, sus clientes).
- La carpeta personal se cambia por una ruta genérica que sigue pareciendo una ruta (`/home/usuario`), para que el modelo escriba rutas válidas, y se devuelve a la real en los argumentos de las herramientas antes de revisar permisos y ejecutar.
- El contexto del equipo se reduce: sin la carpeta personal y sin la versión exacta del sistema, solo "linux", "macOS" o "windows".
- Lo que vuelve del modelo, el texto que se muestra y los argumentos de cada herramienta se restauran antes de usarse. El historial en disco guarda lo real, como hoy.
- Si el enmascarado falla, el pedido no sale.
- Se apagan las conexiones que no son el pedido: búsqueda web y Files API de DeepSeek, aviso de versiones y registro de depuración. Las imágenes no se mandan, porque no se pueden enmascarar.
- Se ve siempre: 🛡️ en la barra de la terminal y del panel, y `/privacidad` para encenderlo o apagarlo. Un proyecto puede encenderlo pero no apagarlo, como en Lumo Code.

Lo que el modo no puede esconder, y la documentación lo dirá:

- El proveedor sabe qué cuenta paga la clave y desde qué IP llega el pedido. Colmena respeta `HTTPS_PROXY`, así que se puede salir por un proxy o una VPN; con un modelo local no sale nada.
- El código del proyecto sí se manda, porque el agente trabaja con él. Lo que se enmascara son datos personales y secretos, no la lógica.
- Los conectores reciben los valores reales, porque son servicios del usuario.

## La IP

Cambiar datos por marcas no esconde la IP. Una IP simulada no sirve: la respuesta tiene que volver a una dirección real. Lo que se hace es salir por otro equipo. Revisé qué ofrecen los agentes: Claude Code acepta `HTTPS_PROXY` y su documentación dice que no acepta proxies SOCKS; Colmena ya aceptaba `HTTPS_PROXY`. Tor se usa como proxy SOCKS5.

undici, que Colmena ya trae, tiene `Socks5ProxyAgent` (MIT). Leí su código: manda el destino como nombre (tipo de dirección 0x03) cuando no es una IP, así que el DNS lo resuelve el proxy y no sale de la máquina; acepta usuario y contraseña (RFC 1929). El manual de Tor dice que `IsolateSOCKSAuth` viene encendido: flujos con otro usuario SOCKS van por otros circuitos. Por eso cada ejecución de Colmena usa un usuario aleatorio.

El diseño: `privacy.proxy` solo desde la configuración del usuario (un proyecto podría desviar el tráfico), todo el tráfico de Colmena por ahí (el cliente del modelo, el despachador global que usan los conectores y el de cada conector o del diagnóstico, nuevo cada vez porque lo cierran al terminar), sin salida directa si el proxy falla, y `--doctor` pregunta la IP de salida al servicio del proyecto Tor (`check.torproject.org/api/ip`) a través del mismo proxy. Las pruebas usan un servidor SOCKS5 real y un nombre de host que solo ese servidor conoce.

## Fases

1. Enmascarado y restauración en el punto único, con las reglas de `redact`, la identidad automática y el contexto reducido. Pruebas con pedidos reales grabados, y medir en el banco que la caché no baja.
2. Interruptor, indicador y página de ajustes; apagar las conexiones extra.
3. Opcional: nombres con `openai/privacy-filter` en ONNX, si el peso y la velocidad lo permiten.
