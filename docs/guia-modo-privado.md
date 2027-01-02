# Guía del modo privado

Vigente desde la 0.9.9.

Esta guía es para cualquier persona, sepa o no programar. Con el modo privado, tus datos personales no salen de tu equipo cuando Colmena le escribe al modelo de IA, y si quieres, tampoco tu dirección IP. Todo se hace con clics.

## Qué hace el modo privado

Cada vez que le pides algo a Colmena, ella le manda al modelo tu pedido, los archivos que lee y lo que muestran los comandos. Con el modo privado encendido, antes de que eso salga de tu equipo, Colmena cambia tus datos por marcas. Por ejemplo, "mi correo es ana@empresa.co" le llega al modelo como "mi correo es <EMAIL_ADDRESS_3fa9c1d2e0>". Cuando el modelo responde, Colmena pone otra vez los datos reales, así que tú ves todo normal y los archivos quedan con los valores correctos.

Se esconden solos tu usuario, tu carpeta personal, el nombre de tu equipo, tu nombre y tu correo, y también los correos, teléfonos, tarjetas, IP y claves que aparezcan. Tú puedes agregar más, como el nombre de tu empresa o de tus clientes.

## Encenderlo en VS Code

- Abre el panel de Colmena y toca el engranaje de arriba.
- Entra a la sección **Privacidad**.
- Marca **Modo privado**. Desde ese momento ves 🛡️ junto al nombre del modelo.
- En **Esto se esconde solo** ves lo que Colmena encontró de ti.
- En **Términos que también se esconden** escribe, uno por línea, los nombres que quieras proteger.
- En **Qué ve el modelo** escribe una frase con tus datos y mira cómo le llegaría al modelo.

## Encenderlo en la terminal

- Escribe `/privacidad` y presiona Enter.
- Con las flechas elige **Modo privado** y presiona Enter. Verás 🛡️ en la barra de abajo.

## Esconder tu IP con Tor

El modo privado esconde tus datos, pero el proveedor del modelo igual ve la dirección IP desde la que llegan los pedidos. Tor es un programa gratuito que hace que tus pedidos salgan por otra dirección, que cambia y que nadie puede unir contigo.

En VS Code:

- En la sección **Privacidad**, en **Esconder mi IP**, elige **Tor**.
- Si Tor ya está corriendo en tu equipo, aparece "Tor está corriendo" y un botón **Usar Tor**. Tócalo y listo.
- Si no está, toca **Instalar Tor**. En Linux y macOS se abre una terminal con el comando ya escrito: presiona Enter y escribe tu contraseña. En Windows se abre la página para descargar el Navegador Tor: instálalo, ábrelo y déjalo abierto.
- Vuelve a Colmena y toca **Comprobar de nuevo**, y después **Usar Tor**.
- Toca **Probar** en **Probar mi conexión**. Debe decir "Sales por ..., una salida de Tor". Desde ahí ves 🛡️🧅 junto al modelo.

En la terminal, escribe `/privacidad` y elige **Esconder mi IP con Tor**. Si Tor no está instalado, Colmena te dice el comando exacto para tu sistema. Después elige **Probar mi conexión**.

## Cuánto pesa Tor

Tor ocupa unos 30 MB en disco y usa entre 30 y 80 MB de memoria, muy poco para cualquier equipo actual. Si quieres ponerle un límite en Linux, en una terminal escribe `sudo systemctl edit tor@default`, pega estas líneas, guarda con Ctrl+X, S y Enter, y reinícialo con `sudo systemctl restart tor@default`:

```ini
[Service]
MemoryMax=150M
CPUQuota=20%
```

Si no lo usas seguido, `sudo systemctl disable --now tor` lo apaga y evita que arranque solo, y `sudo systemctl start tor` lo vuelve a prender.

## Usar otro proxy o una VPN

Si tienes un proxy propio, en **Esconder mi IP** elige **Proxy propio** y pega su dirección, por ejemplo `socks5://127.0.0.1:1080`. Una VPN funciona sin configurar nada en Colmena, porque protege todo tu equipo.

## Comprobar que funciona

- En VS Code, **Probar mi conexión** en la sección Privacidad.
- En la terminal, `/privacidad` y **Probar mi conexión**, o `colmena --doctor`.

## Lo que el modo privado no puede esconder

- Tu cuenta: la clave de la API está a tu nombre, así que el proveedor sabe qué cuenta hace los pedidos, aunque no sepa desde dónde.
- El código de tu proyecto: el agente necesita leerlo para trabajar. Se esconden tus datos personales y tus claves, no la lógica del programa.
- Lo que ya se envió antes de encenderlo.
- Con Tor, los pedidos tardan un poco más.

Si quieres que nada salga de tu equipo, usa un modelo que corra en tu propio computador.

## Si algo no funciona

- Si la prueba dice que el proxy no respondió, revisa que Tor esté corriendo: en Linux, `systemctl status tor@default` debe decir `active (running)`. Mientras el proxy no funcione, Colmena no manda nada: nunca sale un pedido directo por error.
- Si no ves la sección Privacidad, actualiza la extensión de Colmena a la 0.9.9 o más nueva.

Más detalles técnicos en [privacidad](privacidad.md#modo-privado).
