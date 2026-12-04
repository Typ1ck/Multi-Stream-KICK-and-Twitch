# Boe Boe

App web para ver y gestionar hasta 12 streams de Twitch y Kick en una única interfaz. Permite comparar varios streams, cambiar rápidamente entre ellos y conservar configuraciones personales sin cuentas ni dependencias externas.

```bash
python -m http.server 5500
```

## 1. Qué hace el proyecto ahora

Interfaz sin frameworks ni librerías, escrita en HTML5, CSS3 y JavaScript moderno, con iframes para los reproductores/chats y `localStorage` para los datos.

- **Grid de streams**: 1 a 12 streams distribuidos en una cuadrícula cuyo tamaño se calcula dinámicamente para el espacio disponible (`fitBoard`).
- **Foco**: un stream principal a la izquierda y los secundarios en una cuadrícula a la derecha (`layout: "focus"`).
- **Selección de stream**: se marca el stream activo y se puede cambiar desde la propia tarjeta o con el botón de foco en layout de foco.
- **Controles por stream**: mute y volumen por stream. Twitch los aplica el reproductor; Kick conserva los controles nativos dentro del iframe.
- **Kick scale**: ancho virtual para los controles de Kick (`kickMinWidth`, por defecto 960, rango 400–1920) para no cortarlos al escalar el stream.
- **Chat**: carga el chat del stream activo y permite cambiar de stream desde el desplegable del panel.
- **Perfiles**: crear, seleccionar, guardar (debounce) y conservar layout/preferencias por perfil en `localStorage`.

## 2. Estructura del código

- `index.html`: shell, barra superior con toolbar, composer, panel de chat y toast.
- `styles.css`: tema oscuro, layouts grid/flex, responsive, estilos de tarjetas, chat y toast.
- `app.js`: estado, render de streams/chat/perfiles, players de Twitch con cola y reconexión, chat, cálculo de layout, escalado de Kick, resizer del chat.

## 3. Estado guardado

```json
{
  "version": 2,
  "activeProfileId": "default",
  "profiles": [
    {
      "id": "default",
      "name": "Predeterminado",
      "layout": "grid",
      "selectedId": "stream-1",
      "chatSelectedId": "stream-1",
      "streams": [
        {
          "id": "stream-1",
          "platform": "twitch",
          "channel": "example",
          "muted": true,
          "volume": 0.8
        }
      ],
      "chatVisible": true,
      "headerVisible": true
    }
  ]
}
```

- Key de localStorage: `boe-boe:state:v1` (con `boe-boe:kickMinWidth` para el ajuste de Kick).
- Volumen normalizado entre 0 y 1; mute por stream.

## 4. Fuera de alcance (antes descrito aquí, ya no aplicable / sin implementar)

El proyecto dejó de contemplar o implementar varios puntos de la especificación anterior:

- **PiP**: la ventana picture-in-picture fue implementada pero no era alcanzable desde la UI y se eliminó como código muerto.
- **Exportar/importar perfiles**.
- **Renombrar/duplicar/eliminar perfiles**.
- **Reordenar o sustituir streams**.
- **Sincronización entre pestañas** (ni `storage` ni `BroadcastChannel` se usan).
- **Detección automática de plataforma** a partir de la URL del canal.
- **URL de chat de Kick** (`popout`) que todavía requiere verificación contra el embed vigente.
- **CSP** restrictiva.
- **Tests automatizados** (no hay suite ni `package.json`).

## 5. Stack y URLs de integración

- HTML5 semántico, CSS3 con Grid/Flexbox, `aspect-ratio`, variables CSS.
- JS moderno sin framework ni paquetes externos.
- Iframes para reproductores y chats.
- `localStorage` para perfiles y preferencias.
- API embed de Twitch (`player.twitch.tv/js/embed/v1.js`) bajo demanda con cola.
- Kick: `https://player.kick.com/{CHANNEL}?autoplay=true&muted=...`

```text
Twitch player:
https://player.twitch.tv/?channel={CHANNEL}&parent={PARENT_DOMAIN}&autoplay=true&muted=false

Twitch chat:
https://www.twitch.tv/embed/{CHANNEL}/chat?parent={PARENT_DOMAIN}&darkpopout

Kick player:
https://player.kick.com/{CHANNEL}?autoplay=true&muted=false

Kick chat:
https://kick.com/popout/{CHANNEL}/chat
```

## 6. Mejoras futuras

- Sincronización entre pestañas.
- Auto-detección de plataforma y validación de canales.
- Exportar/importar perfiles.
- Gestión de perfiles (renombrar, duplicar, eliminar).
- Reordenar/sustituir streams.
- PiP.
- Detección de estado online antes de cargar.
- Tests y CSP.
