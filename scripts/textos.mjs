// Plain-language texts for each kind of problem, for someone who doesn't code.
// Each one: what happens, what it means for the web or its visitors, how it is fixed.

export const TEXTOS = {
  "web.no-responde": {
    titulo: "La web no responde",
    explicacion: "Al pedir la portada no contesta nada: quien entre ahora no ve la web.",
    arreglo: "Mirar el estado del hosting y el último despliegue.",
  },
  "web.error-servidor": {
    titulo: "La portada da un error del servidor",
    explicacion: "La web contesta con un error en vez de la página: quien entre ahora ve un fallo.",
    arreglo: "Mirar los registros del hosting y deshacer el último cambio si fue él.",
  },
  "web.sin-redireccion-https": {
    titulo: "La web se puede abrir sin conexión segura",
    explicacion: "Quien escribe la dirección sin «https» entra por una conexión que otros pueden leer o alterar por el camino.",
    arreglo: "Activar en el hosting la redirección automática a https (en Cloudflare: «Always Use HTTPS»).",
  },
  "web.cabeceras": {
    titulo: "Faltan protecciones que el navegador aplica si la web se las pide",
    explicacion: "Son instrucciones que la web manda al navegador para que bloquee ataques habituales. No hay un fallo concreto, pero sin ellas un error futuro hace más daño.",
    arreglo: "Añadirlas en la configuración del hosting (en Cloudflare Pages, el fichero `_headers`; HSTS es un interruptor en Cloudflare).",
  },
  "web.cookie": {
    titulo: "Una cookie de sesión va sin proteger",
    explicacion: "Sin esas marcas, la cookie que identifica a quien ha iniciado sesión es más fácil de robar.",
    arreglo: "Añadir las marcas que faltan donde se crea la cookie.",
  },
  "web.expuesto": {
    titulo: "Un fichero privado se puede descargar",
    explicacion: "La web sirve un fichero que no debería ser público y que suele contener contraseñas o el historial del código.",
    arreglo: "Quitarlo de lo que se publica y, si tenía claves, cambiarlas todas: hay que darlas por vistas.",
  },
  "web.privada-abierta": {
    titulo: "Una zona privada se ve sin iniciar sesión",
    explicacion: "Cualquiera con la dirección puede abrir una página que debería estar cerrada.",
    arreglo: "Revisar la regla de acceso de esa ruta (y de la dirección alternativa del hosting, si es esa la que falla).",
  },
  "codigo.secreto": {
    titulo: "Hay una clave secreta escrita en el código",
    explicacion: "Cualquiera con acceso al código (o a su historial) puede usarla para entrar en el servicio al que pertenece.",
    arreglo: "Cambiar la clave en ese servicio, borrarla del código y guardarla como secreto del hosting o del CI.",
  },
  "codigo.fichero-sensible": {
    titulo: "Un fichero de claves está guardado en el repo",
    explicacion: "Los ficheros de este tipo guardan contraseñas o certificados; en el repo los ve cualquiera con acceso, y siguen en el historial aunque se borren.",
    arreglo: "Sacarlo del repo, añadirlo a `.gitignore` y cambiar las claves que tuviera.",
  },
  "codigo.base-de-datos": {
    titulo: "Hay una base de datos guardada en el repo",
    explicacion: "Puede ser solo de pruebas, pero si tiene datos reales los ve cualquiera con acceso al código.",
    arreglo: "Si tiene datos reales, sacarla del repo y añadirla a `.gitignore`.",
  },
  "codigo.variable-publica": {
    titulo: "Un secreto acaba en el navegador",
    explicacion: "Las variables con ese prefijo se meten en el código que descarga cualquier visitante, así que el valor deja de ser secreto.",
    arreglo: "Usarla solo en el servidor (sin el prefijo público) y cambiar el valor actual.",
  },
  deps: {
    explicacion: "Es una pieza de otros sobre la que está hecha la web. Que tenga fallos publicados no significa que se puedan aprovechar aquí, pero conviene ponerla al día.",
    plural: "Son piezas de otros sobre las que está hecha la web. Que tengan fallos publicados no significa que se puedan aprovechar aquí, pero conviene ponerlas al día.",
  },
  "deps.desarrollo": {
    titulo: "Hay herramientas de desarrollo con fallos publicados",
    explicacion: "Solo se usan para construir la web en el ordenador o en el CI: no afecta a la web que ven los visitantes.",
    arreglo: "Actualizarlas cuando se pueda (npm audit fix).",
  },
  "ci.no-hay": {
    titulo: "Nadie comprueba automáticamente los cambios",
    explicacion: "No hay pruebas que se ejecuten solas en cada cambio, así que un error puede llegar a la web sin que nadie lo vea.",
    arreglo: "Añadir una comprobación automática (GitHub Actions) que construya la web y pase las pruebas en cada cambio.",
  },
  "ci.fallo": {
    explicacion: "Las pruebas automáticas de este cambio no pasan: algo se ha roto o el cambio no está terminado.",
    arreglo: "Abrir el registro del fallo y arreglarlo antes de publicar.",
  },
  "lh.lenta": {
    explicacion: "En un móvil normal la página tarda en enseñarse, y parte de quien entra se va antes.",
    arreglo: "Ver qué la frena (imágenes grandes, fuentes o scripts que bloquean) y aligerarlo.",
  },
  "lh.accesibilidad-baja": {
    explicacion: "Quien navega con lector de pantalla o con teclado tiene problemas serios para usarla.",
    arreglo: "Arreglar los fallos de accesibilidad de la lista, empezando por los de la pieza común.",
  },
  "campo.lenta": {
    titulo: "Tus visitantes reales ven la web lenta",
    explicacion: "Son datos de Chrome sobre visitas de verdad de los últimos 28 días, no una prueba de laboratorio.",
    arreglo: "Empezar por la página más visitada: imágenes, fuentes y scripts que bloquean.",
  },
};

// Lighthouse audits translated. Unknown ones fall back to Lighthouse's own title.
const AUDITORIAS = {
  "color-contrast": ["Hay textos con poco contraste", "Algunos textos se leen mal porque su color se parece demasiado al del fondo, sobre todo con el sol en el móvil o con vista cansada.", "Oscurecer o aclarar ese color hasta un contraste de 4,5 a 1. Si es un color de la marca, cambia el aspecto de toda la web: decídelo tú."],
  "aria-hidden-focus": ["Hay enlaces invisibles a los que se llega con el teclado", "Quien navega con el teclado pasa por enlaces que no ve (suele ser un menú cerrado).", "Desactivar esa zona mientras está oculta (atributo `inert`)."],
  "aria-input-field-name": ["Un control no tiene nombre", "Un lector de pantalla lo anuncia sin decir para qué sirve.", "Ponerle una etiqueta (`aria-label`)."],
  "button-name": ["Hay botones sin nombre", "Un lector de pantalla anuncia «botón» sin decir qué hace.", "Ponerle texto o una etiqueta (`aria-label`)."],
  "link-name": ["Hay enlaces sin nombre", "Un lector de pantalla anuncia «enlace» sin decir adónde lleva.", "Ponerle texto o una etiqueta (`aria-label`)."],
  "image-alt": ["Hay imágenes sin descripción", "Quien no ve la imagen no sabe qué hay en ella.", "Añadir un texto alternativo (`alt`); si es decorativa, `alt=\"\"`."],
  label: ["Hay campos de formulario sin etiqueta", "Quien usa lector de pantalla no sabe qué escribir en ellos.", "Asociar cada campo a una etiqueta (`<label>`)."],
  "target-size": ["Hay botones o enlaces demasiado pequeños o juntos", "En el móvil cuesta pulsar el que quieres sin tocar el de al lado.", "Darles más tamaño o más separación (al menos 24 px)."],
  "aria-allowed-role": ["Hay elementos con un papel que no les corresponde", "Detalle técnico: confunde un poco a los lectores de pantalla, pero no impide usar la web.", "Quitar ese `role` o moverlo a un elemento que lo admita."],
  "aria-prohibited-attr": ["Hay una etiqueta de accesibilidad donde no se admite", "Detalle técnico: los lectores de pantalla la ignoran, así que esa descripción no llega a nadie.", "Mover la etiqueta a un elemento que la admita o quitarla."],
  "heading-order": ["Los títulos saltan de nivel", "Quien navega por títulos con un lector de pantalla se pierde en la estructura.", "Usar los niveles de título en orden (h1, h2, h3…)."],
  "html-has-lang": ["La página no dice en qué idioma está", "Los lectores de pantalla la leen con la pronunciación equivocada.", "Añadir `lang` a la etiqueta `<html>`."],
  "document-title": ["Una página no tiene título", "En la pestaña del navegador y en Google no se sabe qué es.", "Añadir `<title>`."],
  "meta-viewport": ["La página impide ampliar en el móvil", "Quien necesita ampliar el texto no puede.", "Quitar `user-scalable=no` / `maximum-scale` de la etiqueta viewport."],
  "link-text": ["Hay enlaces con texto genérico", "«Leer más» o «aquí» no dice adónde lleva el enlace, ni a Google ni a quien usa lector de pantalla.", "Cambiar el texto por uno que diga el destino."],
  "image-aspect-ratio": ["Hay imágenes deformadas", "Se muestran estiradas o aplastadas respecto a su forma real.", "Corregir el ancho y alto declarados."],
  "errors-in-console": ["La página tiene errores internos", "El navegador registra errores al cargarla; puede que algo no funcione.", "Abrir la consola del navegador y arreglar el error."],
  "is-crawlable": ["Google no puede indexar la página", "La página le dice a Google que no la guarde, así que no aparecerá en búsquedas.", "Si debe ser pública, quitar el `noindex`."],
  "meta-description": ["Falta la descripción para buscadores", "Google se inventa el resumen que enseña en los resultados.", "Añadir `<meta name=\"description\">`."],
  "http-status-code": ["La página da error", "Quien la abre ve un fallo en vez de la página.", "Revisar la ruta y el último cambio."],
  "inspector-issues": ["El navegador avisa de problemas en la página", "Suelen ser cookies o recursos mal configurados.", "Abrir el panel «Issues» de las herramientas del navegador."],
};

export function textoAuditoria(id, tituloLighthouse) {
  const t = AUDITORIAS[id];
  if (t) return { titulo: t[0], explicacion: t[1], arreglo: t[2] };
  return { titulo: tituloLighthouse.replace(/`/g, ""), explicacion: "Aviso de Lighthouse.", arreglo: "Ver el detalle en el informe de Lighthouse." };
}
