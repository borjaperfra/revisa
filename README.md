# revisa

Una skill para Claude Code que revisa una web, y su código si lo hay, y te dice en lenguaje llano si te puedes fiar de ella. Está pensada para quien no programa.

Revisa cuatro cosas y les pone un semáforo:

- **Funciona:** que compile y que pasen sus comprobaciones automáticas.
- **Seguridad:** claves escritas en el código, librerías con fallos publicados, protecciones del navegador, ficheros privados que se pueden descargar y zonas privadas que se ven sin iniciar sesión.
- **Velocidad:** Lighthouse en móvil y, si quieres, la velocidad que ven tus visitantes reales.
- **Accesibilidad:** lo que falla para quien navega con teclado o con lector de pantalla.

Para cada problema dice qué significa, qué urgencia tiene y cómo se arregla. Si se lo pides, abre un PR con el arreglo.

```
Veredicto: 🟡 Está bien; hay 2 cosas para cuando se pueda.

|                  |                                                   |            |
| 🟢 Funciona      | 2 de 2 comprobaciones automáticas en verde        | igual      |
| 🟡 Seguridad     | ninguna clave en el código; zonas privadas cerradas; 1 aviso | igual |
| 🟢 Velocidad     | 88-99 en 5 páginas                                | igual      |
| 🟡 Accesibilidad | 95 en 5 páginas; 1 fallo                          | 1 nuevo    |
```

## Instalación

Clona el repo en la carpeta de skills de Claude Code:

```bash
git clone https://github.com/borjaperfra/revisa ~/.claude/skills/revisa
```

Necesitas Node 20 o posterior y Chrome o Chromium (para Lighthouse). Son opcionales `gh` con la sesión iniciada (para leer el CI de GitHub) y `uv` (para revisar librerías de Python).

## Uso

En Claude Code:

```
/revisa example.com
/revisa el PR 12
¿me puedo fiar de este PR?
```

La primera vez que revisa una web, la skill te pregunta lo que necesita y guarda lo que aprende en `~/.revisa/<dominio>.*`: qué páginas medir, cuáles son las zonas privadas, cómo se publica y el historial de revisiones. Así, la siguiente vez te dice qué ha cambiado desde la anterior.

El script también funciona solo, sin Claude:

```bash
node scripts/revisa.mjs --url https://example.com --repo ./mi-web --propia
```

Las opciones están al principio de `scripts/revisa.mjs`.

## Que se revise sola

`loop/` trae dos workflows de GitHub Actions:

- **En cada PR:** cuando la preview está lista, deja un comentario con el semáforo y marca lo que el PR añade respecto a producción.
- **Cada semana y después de cada publicación:** revisa la web en producción y, solo si algo cambia, lo cuenta en un issue.

No usan IA ni claves. Cómo instalarlos: [`loop/README.md`](loop/README.md).

## Para ver la velocidad de tus visitantes reales

Crea una clave gratuita de la API de PageSpeed Insights en Google Cloud y guárdala en la variable `PSI_API_KEY`, o en un secreto del repo con ese nombre si usas el loop. Con ella, `--campo` añade los datos de Chrome sobre visitas reales de los últimos 28 días.

## Qué hace y qué no hace

- Sin `--propia` solo hace comprobaciones pasivas: Lighthouse, cabeceras y páginas públicas. Las pruebas activas (buscar ficheros expuestos y pedir zonas privadas sin sesión) solo se hacen en webs tuyas.
- Lee el código con `git` sin tocar tu checkout. No instala nada para revisar las librerías: le basta el lockfile.
- No fusiona PRs ni publica nada salvo que se lo pidas.

## Comprobar la skill

```bash
node evals/ejecutar.mjs                    # las cinco webs de prueba
node evals/ejecutar.mjs --sin-lighthouse   # sin las que necesitan Chrome
```

Levanta cinco webs con problemas puestos a propósito y comprueba que el script encuentra todo lo que debe y nada más. Una de ellas está llena de trampas que no deben saltar: claves de ejemplo, `.env.example`, claves públicas por diseño. Si cambias el script, ejecútalo; si añades una comprobación, añade también su web de prueba.

## Licencia

MIT. Ver [LICENSE](LICENSE).
