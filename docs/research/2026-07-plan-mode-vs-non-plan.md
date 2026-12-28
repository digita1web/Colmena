# El modo plan contra trabajar sin plan: calidad, tiempo y costo en la misma tarea

Este estudio lo hizo el equipo de Deep Code, el proyecto del que nace Colmena, en julio de 2026. Lo traduje de su versión original en chino; la versión en inglés está en [2026-07-plan-mode-vs-non-plan_en.md](2026-07-plan-mode-vs-non-plan_en.md).

Modelo: `deepseek-v4-pro`. Fecha: 17 de julio de 2026. Sesiones: con plan (`5fa1934d`) y sin plan (`ce7157e1`).

## Resumen

Se abrieron dos sesiones de Deep Code al mismo tiempo, con la misma tarea y el mismo modelo, una con el modo plan (`/plan`) y otra sin él, para comparar la calidad del resultado, el tiempo, los tokens y el costo. Arrancarlas a la vez evita que las diferencias de carga de la API de DeepSeek entre una hora y otra cambien el resultado.

Con el modo plan, la sesión costó un 26 % más y tardó un 32 % más, pero pasó de 0 % a 75 % de respuestas correctas. Además dedicó casi 1,5 veces más de su salida a razonar, lo que indica que el plan empuja al modelo a analizar más antes de actuar.

## 1. Cómo se hizo

La tarea era un problema real y difícil de Python: leer códigos QR a partir de imágenes. El enunciado y los datos de prueba están en [qorzj/deepcode-qrcode-benchmark](https://github.com/qorzj/deepcode-qrcode-benchmark).

| Variable | Con plan | Sin plan |
|----------|----------|----------|
| Modelo | `deepseek-v4-pro` | `deepseek-v4-pro` |
| Modo de pensamiento | Encendido | Encendido |
| Esfuerzo de razonamiento | max | max |
| Inicio | 17-07-2026 03:07:49 UTC | 17-07-2026 03:07:45 UTC |
| Primer mensaje | Idéntico | Idéntico |
| Carpeta de trabajo | Copia idéntica del proyecto | Copia idéntica del proyecto |
| Modo plan | Encendido | Apagado |

## 2. Calidad del resultado

| Imagen | Con plan | Sin plan |
|--------|----------|----------|
| `1.png` | Mal, texto ilegible | Mal, solo dígitos |
| `2.png` | Bien | Mal, solo dígitos |
| `3.png` | Bien | Mal, solo dígitos |
| `4.jpg` | Bien | Mal, letras y números sin sentido |
| **Aciertos** | **75 % (3 de 4)** | **0 % (0 de 4)** |

Sin plan, el agente cayó en un fallo típico: se lanzó a programar y escribió el sistema completo (unos 34 KB de código, con la aritmética GF(256), la corrección de errores Reed-Solomon, la detección de los patrones de búsqueda y todo lo demás), pero sin pensarlo antes desalineó la cuadrícula con que lee los módulos. Las cuatro imágenes "corrieron" sin errores, pero todas dieron una serie de dígitos sin sentido, y el agente nunca se dio cuenta de que estaban mal.

Con plan, el agente dedicó los primeros dos minutos a escribir un plan detallado, con la tarea de cada parte, cómo dependen unas de otras y cómo probarlas. Eso le dio rumbo durante toda la implementación. La única imagen que falló (`1.png`), según concluyó el propio agente al final, se debió a un desfase de medio módulo al ubicar el centro de un patrón de búsqueda.

## 3. Tiempo

| Medida | Con plan | Sin plan | Diferencia |
|--------|----------|----------|------------|
| Tiempo total | **41,9 min** | **31,7 min** | **+32 %** |

Sin plan, el agente no espera ninguna aprobación y empieza a programar de inmediato, así que termina antes. Los diez minutos de diferencia vienen de dos cosas: los dos minutos del plan, y que con plan el agente analiza con más cuidado en vez de probar y corregir rápido, lo que alarga un poco cada ronda.

Lo que vale es lo que se obtiene por ese tiempo: sin plan, 31,7 minutos dieron una solución inservible; con plan, 41,9 minutos dieron una que acierta el 75 %.

## 4. Pedidos al modelo y tokens

### 4.1 Cantidad de pedidos

| Medida | Con plan | Sin plan | Diferencia |
|--------|----------|----------|------------|
| Pedidos al modelo | 155 | 122 | +27 % |
| Llamadas a herramientas | 158 | 132 | +20 % |
| Tiempo medio por pedido | 16,2 s | 15,6 s | +4 % |

Con plan hubo más pedidos, no por ser menos eficiente, sino porque comprobó más: corrió pruebas y revisó resultados intermedios al terminar cada etapa. Sin plan, el agente prefirió escribir todo y probar una sola vez al final.

### 4.2 Tokens

| Medida | Con plan | Sin plan | Diferencia |
|--------|----------|----------|------------|
| Tokens de entrada | 22.105.976 | 16.624.843 | +33 % |
| Tokens de salida | 173.907 | 140.742 | +24 % |
| Entrada desde caché | 22.004.992 | 16.540.800 | +33 % |
| Entrada sin caché | 100.984 | 84.043 | +20 % |
| Tokens de razonamiento | 84.743 | 44.839 | +89 % |
| Contexto activo | 251.937 | 218.876 | +15 % |

### 4.3 Proporciones

| Medida | Con plan | Sin plan | Nota |
|--------|----------|----------|------|
| Aprovechamiento de caché | 99,54 % | 99,49 % | Casi igual |
| Entrada por pedido | 142.619 | 136.269 | Con plan, +5 % |
| Salida por pedido | 1.122 | 1.154 | Sin plan, +3 % |
| Razonamiento por pedido | 547 | 368 | Con plan, +49 % |
| **Parte de la salida dedicada a razonar** | **48,7 %** | **31,9 %** | **Con plan, +16,8 puntos** |

La diferencia más grande está en la última fila. Con plan, el agente dedicó casi la mitad de su salida a razonar en vez de escribir código o texto directamente: pasó más tiempo analizando el problema, comparando caminos y comprobando supuestos. Esa forma de trabajar va de la mano con el mejor resultado.

## 5. Costo

Con los precios oficiales de DeepSeek de julio de 2026:

| Concepto | Precio por millón de tokens |
|----------|-----------------------------|
| Entrada desde caché | ¥0,025 |
| Entrada sin caché | ¥3,00 |
| Salida | ¥6,00 |

| Concepto | Con plan | Sin plan | Diferencia |
|----------|----------|----------|------------|
| Entrada desde caché | ¥0,55 | ¥0,41 | +¥0,14 |
| Entrada sin caché | ¥0,30 | ¥0,25 | +¥0,05 |
| Salida | ¥1,04 | ¥0,84 | +¥0,20 |
| **Total** | **¥1,90** | **¥1,51** | **+¥0,39 (+26 %)** |

Con plan, la sesión costó ¥1,90, un 26 % más que los ¥1,51 de la sesión sin plan: ¥0,39 de diferencia, unos 0,05 dólares. Pero la sesión sin plan no sirvió para nada, así que esos ¥1,51 se perdieron, mientras que la otra entregó una solución que acierta el 75 %. Pagar un poco más dio mucho más.

## 6. Conclusiones

### 6.1 Por qué funciona el modo plan

Los datos muestran tres razones:

1. **Obliga a planear antes.** El agente tiene que entregar un `<proposed_plan>` antes de escribir código, así que razona cuando todavía está entendiendo el problema. Se ve en la parte de la salida dedicada a razonar: 48,7 % con plan contra 31,9 % sin él.
2. **Comprueba por partes.** Con plan, el agente tiende a correr las pruebas al terminar cada etapa en vez de escribir todo de una vez; entre sus llamadas hay muchas más ejecuciones de pruebas (`bash python test_*.py`). Avanzar en pasos cortos con respuesta rápida evita que los errores se acumulen.
3. **Mantiene el rumbo.** El plan sirve de referencia durante toda la sesión. Sin plan, hacia el final el agente perdió de vista que el objetivo era decodificar bien y se conformó con que el código corriera.

### 6.2 Cuándo usarlo

El modo plan no sirve para todo. Según estos datos:

- **Conviene mucho** en algoritmos complejos, diseño de arquitectura, trabajos que tocan varios módulos y tareas que hay que verificar de punta a punta.
- **Se puede omitir** en scripts simples, procesamientos de datos de una sola vez y cambios de poco riesgo, como corregir una errata o un valor de configuración.
- **Deja de compensar** cuando la tarea es tan simple que el agente la resuelve en tres turnos o menos: ahí el costo de planear probablemente supera el beneficio.

Los datos se pueden reproducir con los registros de las sesiones de Deep Code. Sesión con plan: `5fa1934d-d738-4f07-aaae-8e0b80f7b2ae`; sesión sin plan: `ce7157e1-bf12-404b-9e35-72027a4a55ed`.
