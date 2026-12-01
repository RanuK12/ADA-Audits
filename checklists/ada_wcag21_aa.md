# Checklist ADA — WCAG 2.1 AA

Checklist de accesibilidad para auditorías WCAG 2.1 Nivel AA (PyMEs). Cada regla incluye el criterio de aceptación, el ejemplo de incumplimiento y el impacto en plata o riesgo legal.

## 1. Contraste de color mínimo (WCAG 1.4.3 — Nivel AA)

**Criterio de aceptación:** Todo texto y texto de imagen contra su fondo debe tener una relación de contraste de al menos 4.5:1 (texto normal) o 3:1 (texto grande ≥18pt o 14pt negrita). Los componentes de UI y objetos gráficos deben tener al menos 3:1 contra el color adyacente.

**Ejemplo de incumplimiento:** Texto gris claro (#999) sobre fondo blanco (#fff) → relación ~2.8:1. Usuarios con baja visión no leen el contenido.

**Impacto en plata o riesgo legal:** Usuarios con baja visión no leen precios ni botones de compra → pérdida estimada de ventas. Riesgo de demanda por incumplimiento ADA / EN 301 549.

**Fix:** Ajustar el contraste del texto a 4.5:1 mínimo y de componentes UI a 3:1.

---

## 2. Texto alternativo en imágenes (WCAG 1.1.1 — Nivel A, requerido para AA)

**Criterio de aceptación:** Toda imagen que transmita información debe tener un `alt` descriptivo y significativo. Imágenes decorativas deben tener `alt=""` vacío para ser ignoradas por lectores de pantalla.

**Ejemplo de incumplimiento:** `<img src="logo.png">` sin atributo `alt`, o `alt="imagen"` genérico.

**Impacto en plata o riesgo legal:** Usuarios ciegos no entienden el contenido visual → exclusión de clientes y exposición legal por no accesibilidad.

**Fix:** Agregar `alt` descriptivo a imágenes informativas y `alt=""` a decorativas.

---

## 3. Navegación por teclado (WCAG 2.1.1 — Nivel A, requerido para AA)

**Criterio de aceptación:** Toda funcionalidad del sitio debe ser operable solo con teclado (tab, enter, espacio, flechas). No debe haber "trampas de teclado" donde el foco quede atrapado.

**Ejemplo de incumplimiento:** Menú desplegable que solo se abre con clic del mouse, o modal que no se cierra con Escape.

**Impacto en plata o riesgo legal:** Usuarios con discapacidad motriz no pueden navegar ni comprar → pérdida de conversión y riesgo legal.

**Fix:** Asegurar que todos los elementos interactivos reciban foco y sean operables por teclado.

---

## 4. Etiquetas y nombres de controles de formulario (WCAG 1.3.1, 3.3.2 — Nivel A/AA)

**Criterio de aceptación:** Cada campo de formulario debe tener una etiqueta visible asociada (`<label for="...">` o `aria-label`). Los errores de validación deben identificarse en texto y sugerir corrección.

**Ejemplo de incumplimiento:** Input sin `<label>`, solo con placeholder. Mensaje de error genérico "Campo inválido" sin decir cuál es el campo ni cómo corregirlo.

**Impacto en plata o riesgo legal:** Usuarios de lectores de pantalla no saben qué rellenar → abandono de formularios de contacto/compra → pérdida de leads y ventas.

**Fix:** Asociar `<label>` a cada input y mostrar errores de validación específicos y accionables.

---

## 5. Indicador de foco visible (WCAG 2.4.7 — Nivel AA)

**Criterio de aceptación:** Todo elemento que reciba foco de teclado debe tener un indicador de foco visible (outline o borde) con suficiente contraste, nunca ocultado por otros elementos.

**Ejemplo de incumplimiento:** `outline: none` en botones o inputs sin reemplazo visual del foco.

**Impacto en plata o riesgo legal:** Usuarios que navegan por teclado no saben dónde están → desorientación y abandono del sitio → pérdida de conversión.

**Fix:** Restaurar o reemplazar el indicador de foco visible con contraste suficiente y sin que quede oculto.

---

## Cómo usar este checklist

1. Recorrer cada página del sitio del cliente.
2. Marcar cada regla como Cumple / No cumple / N/A.
3. Para cada "No cumple", registrar: elemento, página, captura antes/después, y recomendación de fix.
4. El informe de venta (`generate_report.py`) traduce cada hallazgo en dinero perdido o riesgo legal y cierra con CTA para contratar la corrección.

---
*Generado por Ranuk IT Solutions — Auditorías de accesibilidad WCAG 2.1 AA para PyMEs.*