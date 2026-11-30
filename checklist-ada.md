# Checklist ADA / WCAG 2.1 AA — Ranuk IT Solutions

Checklist de accesibilidad para auditorías web. Cada regla incluye el criterio de aceptación y un ejemplo de código (❌ no accesible / ✅ accesible).

---

## 1. Contraste de color mínimo 4.5:1 (1.4.3)

**Criterio:** Todo texto normal debe tener un contraste de al menos 4.5:1 contra su fondo. Texto grande (≥18pt o ≥14pt negrita) acepta 3:1.

**Ejemplo:**

```css
/* ❌ Incorrecto: gris claro sobre blanco, contraste ~1.6:1 */
.badge { color: #aaaaaa; background: #ffffff; }

/* ✅ Correcto: gris oscuro sobre blanco, contraste ~11:1 */
.badge { color: #333333; background: #ffffff; }
```

**Verificación:** usa el DevTools "Color picker" o una herramienta de contraste; el ratio debe ser ≥4.5:1.

---

## 2. Texto alternativo significativo en imágenes (1.1.1)

**Criterio:** Cada `` debe tener un `alt` descriptivo. Imágenes decorativas usan `alt=""`. No uses nombres de archivo como alt.

**Ejemplo:**

```html
<!-- ❌ Incorrecto: nombre de archivo -->
<img src="logo-ranuk.png" alt="logo-ranuk.png">

<!-- ✅ Correcto: descriptivo -->
<img src="logo-ranuk.png" alt="Logo de Ranuk IT Solutions">

<!-- Imagen decorativa -->
<img src="divisor.png" alt="" aria-hidden="true">
```

---

## 3. Navegación completa por teclado (2.1.1, 2.4.3, 2.4.7)

**Criterio:** Toda funcionalidad debe ser operable solo con teclado (Tab, Enter, Espacio, flechas). El foco debe ser visible y nunca quedar atrapado.

**Ejemplo:**

```html
<!-- ❌ Incorrecto: div sin tabindex ni role, inaccesible por teclado -->
<div onclick="abrirMenu()">Abrir menú</div>

<!-- ✅ Correcto: botón semántico con foco visible -->
<button type="button" aria-expanded="false" aria-controls="menu">Abrir menú</button>
```

```css
/* ✅ Indicador de foco visible */
button:focus-visible {
  outline: 3px solid #0066ff;
  outline-offset: 2px;
}
```

---

## 4. Etiquetas asociadas a controles de formulario (1.3.1, 3.3.2)

**Criterio:** Cada input, select y textarea debe tener un `<label>` asociado mediante `for`/`id` (o `aria-label`). Los errores deben anunciarse con `aria-describedby`.

**Ejemplo:**

```html
<!-- ❌ Incorrecto: input sin label asociado -->
<input type="email" placeholder="Correo electrónico">

<!-- ✅ Correcto: label + aria-describedby para errores -->
<label for="email">Correo electrónico</label>
<input type="email" id="email" name="email"
       aria-describedby="email-error" aria-invalid="false">
<span id="email-error" role="alert" style="display:none;">
  Ingresá un correo válido.
</span>
```

---

## 5. Estructura de encabezados jerárquica (1.3.1, 2.4.10)

**Criterio:** Los encabezados (`<h1>` a `<h6>`) deben usarse en orden jerárquico sin saltar niveles. Solo un `<h1>` por página.

**Ejemplo:**

```html
<!-- ❌ Incorrecto: salta de h2 a h4 -->
<h2>Servicios</h2>
<h4>Auditoría ADA</h4>

<!-- ✅ Correcto: jerarquía respetada -->
<h1>Ranuk IT Solutions</h1>
<h2>Servicios</h2>
<h3>Auditoría ADA / WCAG 2.1 AA</h3>
```

---

## Cómo usar este checklist

1. Revisá cada regla en cada página de la auditoría.
2. Marcá "OK" o "FALLA" con captura de evidencia.
3. Las fallas se priorizan por impacto: contraste y teclado son críticas (bloquean uso).

---

*Generado por Ranukita — Ranuk IT Solutions. WCAG 2.1 Nivel AA.*