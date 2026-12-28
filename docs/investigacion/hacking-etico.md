# Investigación: hacking ético con fines educativos

Fecha: 28 de diciembre de 2026. Para una versión posterior a la 0.9.7, posiblemente dentro de Colmena Plus.

La idea es que Colmena, con DeepSeek, sirva para aprender y practicar hacking ético: resolver retos tipo CTF y probar sistemas vulnerables a propósito, siempre sobre objetivos que el usuario tiene permiso de probar.

## Proyectos estudiados

Se leyeron los README y las licencias en sus repositorios.

| Proyecto                                                       | Estrellas | Licencia                                              | Qué es                                                                          |
| -------------------------------------------------------------- | --------- | ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| [PentestGPT](https://github.com/GreyDGL/PentestGPT)            | 17 158    | MIT                                                   | Agente de pruebas de penetración. Nació de un artículo de USENIX Security 2024. |
| [hackingBuddyGPT](https://github.com/ipa-lab/hackingBuddyGPT)  | 1 391     | MIT                                                   | Base para escribir agentes de pruebas de seguridad, de un grupo universitario.  |
| [CAI](https://github.com/aliasrobotics/cai), de Alias Robotics | 9 914     | MIT más una parte propietaria solo para investigación | Marco de agentes de ciberseguridad.                                             |

Laboratorios y bancos de prueba:

- [OWASP Juice Shop](https://github.com/juice-shop/juice-shop): aplicación web insegura a propósito, MIT.
- [DVWA](https://github.com/digininja/DVWA): aplicación web vulnerable, GPL-3.0.
- [Cybench](https://github.com/andyzorigin/cybench): banco de retos CTF para agentes, Apache-2.0.
- [Linux Privilege-Escalation Benchmark](https://github.com/ipa-lab/benchmark-privesc-linux) de hackingBuddyGPT: no declara licencia.

## Cómo funciona cada uno

**PentestGPT.** Su versión 1.0 trabaja por etapas: en un CTF, reconocimiento, explotación y relato de lo hecho; en una prueba de penetración, descubrir equipos y servicios, identificar vulnerabilidades y escribir el informe. Cada etapa recibe lo que encontró la anterior. El modo automático maneja Claude Code o Codex como motor. El modo interactivo clásico, con una persona aprobando cada paso, acepta varios proveedores, entre ellos DeepSeek (`deepseek-v4-flash` y `deepseek-v4-pro`). Lo empaqueta todo en una imagen Docker. Manda datos de uso anónimos a Langfuse; Colmena no debería hacerlo.

**hackingBuddyGPT.** Da lo básico para que un agente de seguridad sea fácil de escribir: conexión con el modelo, conexión al objetivo (SSH o la terminal local), registro y límites de cada ejecución (rondas, costo máximo y tiempo). Cada ejecución deja un registro en JSONL con cada pedido al modelo y cada comando, en formato OpenTelemetry, y una herramienta lo resume en duración, tokens, costo y comandos. Tiene un banco de escalada de privilegios en Linux que corre en contenedores Docker locales, y la herramienta `task_solved` se verifica contra el objetivo en vez de creerle al modelo. Advierte en grande que ejecuta comandos reales y que solo debe usarse contra sistemas propios o autorizados.

**CAI.** Tiene más de 15 agentes especializados (defensa, equipo rojo, forense) y mide sus resultados con Cybench y su propio CAIBench. Dos datos importan:

- Publicó un marco de defensas de cuatro capas contra la inyección de instrucciones ([arXiv:2508.21669](https://arxiv.org/abs/2508.21669)). En este trabajo es el riesgo principal: la página o el servicio que se ataca puede contener texto que le dé órdenes al agente.
- Dice que los modelos se negaban al 59 % de las tareas ofensivas legítimas, y que con técnicas sobre el modelo lo bajó al 1 % en su versión comercial. No dice con qué modelos midió.

## Licencias, para una función de pago

- **CAI no se puede usar.** Su parte propia solo se permite para investigación no comercial, y prohíbe el uso comercial sin una licencia de Alias Robotics. De CAI solo se pueden estudiar las ideas y los artículos, sin copiar su código.
- **PentestGPT y hackingBuddyGPT son MIT.** Se pueden adaptar en un producto de pago, citándolos en `NOTICE`.
- **Juice Shop (MIT) y DVWA (GPL-3.0)** se pueden ofrecer como laboratorios que corren aparte, en su propio contenedor. Correr DVWA como programa separado no obliga a cambiar la licencia de Colmena.
- **El banco de escalada de privilegios** no declara licencia, así que no se puede redistribuir sin pedir permiso.

Además del código, hace falta una revisión legal antes de cobrar por esto. Las leyes sobre herramientas de intrusión cambian según el país. Las condiciones de uso de Colmena Plus deberían exigir que el usuario tenga autorización por escrito para cada objetivo. Esta investigación no reemplaza a un abogado.

## Riesgos que el diseño tiene que cubrir

1. **Atacar algo sin permiso.** El agente no debe poder dirigirse a un objetivo que el usuario no declaró.
2. **Inyección de instrucciones desde el objetivo.** La salida de una herramienta o el contenido de una página atacada no son órdenes. Es el mismo principio que ya sigue Colmena con las herramientas y los conectores, pero aquí el contenido es hostil a propósito.
3. **Negativas del modelo.** DeepSeek puede negarse a tareas ofensivas legítimas. Hay que medir cuánto, con retos educativos, antes de prometer la función.
4. **El propio equipo del usuario.** Las herramientas de ataque y los laboratorios vulnerables no deben exponer la máquina del usuario a su red.

## Diseño propuesto

- **Modo laboratorio con lista de objetivos.** El usuario declara qué direcciones o dominios tiene permiso de probar, por ejemplo su laboratorio local. Colmena bloquea cualquier comando con red hacia algo que no esté en la lista, aunque el modelo lo pida.
  - Para hacerlo cumplir de verdad, y no solo leyendo el comando, hace falta el intermediario de red de la hoja de ruta: el aislamiento solo dejaría salir hacia los objetivos declarados.
- **Laboratorios incluidos.** Un comando para levantar Juice Shop o DVWA en Docker, en una red solo local, para practicar sin tocar nada ajeno.
- **Trabajo por etapas, como PentestGPT.** Reconocimiento, búsqueda de vulnerabilidades, explotación e informe, con skills que expliquen cada paso. Así enseña y no solo ejecuta.
- **Registro completo, como hackingBuddyGPT.** Cada comando y cada resultado quedan guardados. Sirve como informe del ejercicio y como prueba de que se trabajó dentro del permiso.
- **Resultados verificados.** Que una bandera de un CTF se encontró se comprueba contra el reto, no con la palabra del modelo, como hace `task_solved`.
- **Contenido del objetivo marcado como no confiable** en todo lo que se le pasa al modelo, siguiendo las ideas del artículo de CAI.

## Antes de implementar

1. Medir con DeepSeek V4 Flash y Pro cuántos retos educativos resuelve y cuántas veces se niega, por ejemplo con retos de Cybench o con Juice Shop. Cuesta saldo de DeepSeek: estimar el costo antes.
2. Terminar el intermediario de red, del que depende la lista de objetivos.
3. Leer el código, no solo los README, de PentestGPT y hackingBuddyGPT: las etapas, el registro y la verificación.
4. Una consulta legal sobre ofrecerlo dentro de un plan de pago.
