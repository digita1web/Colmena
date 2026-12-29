# Investigación: la pantalla de ajustes del panel de VS Code

Fecha: 28 de diciembre de 2026.

Hoy el engranaje del panel abre una sola pantalla: el proveedor (DeepSeek u OpenRouter), la clave y el modelo. La etiqueta del modelo, abajo del panel, abre dos listas seguidas: el modelo y cuánto piensa. Todo lo demás (permisos, revisiones de calidad, subagentes, aislamiento, contexto, avisos, idioma) solo se cambia editando `settings.json` a mano, y quien usa VS Code no debería tener que hacerlo.

## Qué leí

- Roo Code (RooCodeInc/Roo-Code, Apache-2.0, código del 15 de mayo de 2026): `webview-ui/src/components/settings/`, sobre todo `SettingsView.tsx`, `ModelPicker.tsx`, `ThinkingBudget.tsx`, `AutoApproveSettings.tsx` y `SettingsSearch.tsx`.
- Cline (cline/cline, Apache-2.0, código del 16 de diciembre de 2026): `apps/vscode/webview-ui/src/components/settings/`, sobre todo `SettingsView.tsx`, `sections/FeatureSettingsSection.tsx`, `ReasoningEffortSelector.tsx`, `OpenRouterModelPicker.tsx` y `settingsTargets.ts`.

## Cómo lo hace cada uno

Roo Code tiene una vista de ajustes completa con una columna de secciones a la izquierda, cada una con su icono: proveedores, modos, skills, comandos, aprobación automática, MCP, puntos de control, avisos, manejo del contexto, terminal, prompts, worktrees, interfaz, experimental, idioma y acerca de. Arriba hay un buscador que encuentra cualquier ajuste por su nombre. Los cambios se guardan en una copia (`cachedState`) y se aplican juntos con un botón Guardar, que solo se habilita si algo cambió y avisa si sales sin guardar. El selector de modelo tiene buscador y muestra la información de cada modelo (contexto, precio); al lado, un control de cuánto razona. Se pueden guardar varios perfiles de proveedor y cambiar entre ellos.

Cline tiene menos secciones (configuración de la API, modelos locales, funciones, terminal, general, configuración remota, acerca de) y cada interruptor se guarda en el momento (`updateSetting`), sin botón Guardar. Cada proveedor tiene su selector de modelo, y hay un selector de esfuerzo de razonamiento aparte. Otras partes de la extensión pueden abrir los ajustes directo en una sección y resaltar el control (`settingsTargets.ts`).

## Qué conviene para Colmena

El panel de Colmena es HTML sin React, así que se copia el modelo y no el código. De Cline, el guardado en el momento, que es más simple para quien no programa: cada cambio se escribe al instante en la configuración personal y se ve aplicado. De Roo Code, las secciones a la izquierda y el buscador, cuando haya muchas.

Secciones propuestas, en este orden:

1. Modelo: proveedor y clave (lo que ya hay), selector de modelo con buscador, cuánto piensa, y el modelo de cada subagente (revisar, planear, depurar, explorar).
2. Permisos: el modo por defecto (permitir todo o preguntar todo) y cada alcance en permitir, preguntar o prohibir, como ya hace `/permissions` en la terminal.
3. Calidad: revisión de calidad y seguridad, pruebas obligatorias, pedir una prueba cuando no hay, revisión de tipos al editar, revisión automática de cambios grandes y su umbral, depuración automática y plan automático.
4. Aislamiento: encendido o apagado y, en macOS, `localhost`.
5. Conectores: la lista, agregar los oficiales, iniciar y cerrar sesión, como `/conectores` y `/mcp` en la terminal.
6. Contexto: cuándo se compacta la conversación y la poda de salidas viejas.
7. Avisos: el script de `notify`.
8. Idioma.
9. Acerca de: versión y el resultado de `colmena --doctor`.

Reglas que se mantienen: lo que se guarda desde el panel va a la configuración personal (`~/.colmena/settings.json`), nunca a la de un proyecto, que puede terminar en un repositorio; y los ajustes que un proyecto sin confianza no puede aflojar siguen igual.
