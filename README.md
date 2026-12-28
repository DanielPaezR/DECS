# DECS — Sistema de Gestión Empresarial (Aruba)

PWA de gestión empresarial: usuarios/roles, marcación de horas, proyectos y
actividades, evidencias fotográficas y dashboard de supervisor. Interfaz en
español, inglés y papiamento.

**Stack**: React + TypeScript + Vite (`/client`) · Node + Express + TypeScript
+ Prisma (`/server`) · PostgreSQL.

Monorepo con dos paquetes independientes (`/client` y `/server`), cada uno
con su propio `package.json`. Ambos se despliegan solos en cada push a
`main`: los dos en el mismo proyecto de Railway (servicio del backend con
Root Directory `server`, servicio de la app web con Root Directory
`client`). Mientras se termina el paso de Vercel a Railway, el cliente
también sigue publicándose en Vercel (ver más abajo).

## Cliente

| | |
|---|---|
| Razón social | Danijofy Electrical & Construction Services N.V. |
| Nombre comercial | DECS |
| Dirección | Paradera 34 O, Oranjestad, Aruba |
| Teléfono | +2975934177 |
| Correo | danijofy@hotmail.com |

Paleta de marca y logo en `client/src/index.css` (`:root`) y
`client/public/logo_cropped.png` / `pwa-*.png` / `apple-touch-icon.png`.

## Desarrollo local

Requiere Node 20+, Docker y Docker Compose.

1. Levanta Postgres 16 en un contenedor local:

   ```bash
   docker compose up -d
   ```

   Esto crea una base `app_dev` persistida en un volumen (`postgres_data`),
   expuesta en `localhost:5433` (no 5432, para no chocar con instalaciones
   nativas de Postgres que ya puedas tener corriendo). Credenciales de
   desarrollo definidas en [docker-compose.yml](docker-compose.yml).

2. Backend:

   ```bash
   cd server
   cp .env.example .env
   npm install
   npx prisma migrate dev
   npm run prisma:seed   # crea el primer usuario Jefe
   npm run dev           # http://localhost:4000
   ```

   El `DATABASE_URL` de `.env.example` ya apunta al contenedor de
   `docker-compose.yml`; no hace falta cambiarlo para desarrollo local.

3. Frontend:

   ```bash
   cd client
   cp .env.example .env
   npm install
   npm run dev            # http://localhost:5173
   ```

Para bajar el contenedor de Postgres (conservando los datos):
`docker compose down`. Para borrar también los datos: `docker compose down -v`.

### Alternativa: backend también en Docker

En algunas máquinas (típicamente con VPN/antivirus corporativo) el proceso
de Node que corre nativo en el host no logra conectarse al Postgres del
contenedor por `localhost`, aunque el contenedor esté sano — la conexión
queda interceptada antes de llegar a Postgres (sin error del lado de la
base de datos). Si `npm run dev` nativo te da `500` en cualquier ruta que
toque la base, usa el servicio `server` del compose en su lugar: corre
la app **dentro** de Docker, en la misma red que Postgres, hablándole por
el nombre del servicio (`postgres:5432`) en vez de `localhost`.

```bash
docker compose up -d --build   # postgres + server
```

- Backend disponible en `http://localhost:4000` (igual que con `npm run dev` nativo).
- Hot reload: el código de `./server` está montado como volumen, así que los
  cambios se reflejan sin rebuild (`docker compose up -d --build` solo hace
  falta si cambias `package.json`/`Dockerfile.dev`).
- Usa `server/.env.docker` (no `server/.env`) para sus variables — ya viene
  con `DATABASE_URL` apuntando a `postgres:5432` y con las mismas variables
  `SEED_*` de `.env.example`. `server/.env` sigue siendo el que usa la CLI
  de Prisma desde el host (`npx prisma migrate dev`, etc.), así que no hay
  que tocarlo.
- El cliente (`/client`) sigue corriendo nativo con `npm run dev`, sin
  problema — el bloqueo es específicamente hacia Postgres, no hacia HTTP.
- Logs: `docker logs -f proyecto_daniel_server`.

## Despliegue en Railway (backend)

Railway despliega **solo `/server`**.

- **Root Directory**: `server`
- **Build Command**: por defecto (`npm run build`, que corre `tsc && prisma generate`)
- **Start Command**: por defecto (`npm start`, que corre `prisma migrate deploy`
  y luego `node dist/server.js` — aplica migraciones pendientes en cada deploy
  antes de levantar el servidor)
- `postinstall` corre `prisma generate` automáticamente después de `npm install`,
  antes del build.

### Variables de entorno necesarias

Ver [server/src/config/env.ts](server/src/config/env.ts) para la lista completa
que lee el servidor:

| Variable | Requerida | Notas |
|---|---|---|
| `DATABASE_URL` | Sí | Si usas el plugin de Postgres de Railway, la inyecta automáticamente. |
| `JWT_ACCESS_SECRET` | Sí | String largo y aleatorio. |
| `JWT_REFRESH_SECRET` | Sí | String largo y aleatorio, distinto del anterior. |
| `JWT_ACCESS_EXPIRES_IN` | No | Default `15m`. |
| `JWT_REFRESH_EXPIRES_IN_DAYS` | No | Default `30`. |
| `CORS_ORIGIN` | No | Default `http://localhost:5173` — **cámbialo a la URL real del cliente en producción**, o el navegador bloqueará las peticiones. Acepta varias direcciones separadas por coma (sin espacios), p. ej. la vieja y la nueva mientras dura un cambio de dirección. |
| `PORT` | No | Railway la asigna automáticamente; no hace falta fijarla a mano. |
| `NODE_ENV` | No | Poner `production`. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Sí | Push notifications. Generar con `npx web-push generate-vapid-keys` (dentro de `server/`). La clave pública también va en `client/.env`/`.env.production` como `VITE_VAPID_PUBLIC_KEY` — **debe ser exactamente el mismo par**. |
| `VAPID_SUBJECT` | Sí | `mailto:` o `https:` de contacto, requerido por el estándar VAPID (no es secreto). |
| `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` | Sí | Almacenamiento de evidencias fotográficas. Sacar del dashboard de Cloudinary (Settings → API Keys). |

`SEED_JEFE_EMAIL` / `SEED_JEFE_PASSWORD` solo se usan al correr manualmente
`npm run prisma:seed` (por ejemplo desde la shell de Railway la primera vez).

### Evidencias fotográficas (Cloudinary)

Las evidencias se suben directo a Cloudinary (`server/src/config/storage.ts`)
— **nunca tocan el disco del contenedor**, ni en desarrollo ni en producción.
Es el mismo flujo en ambos entornos a propósito (sin un branch "si es local,
disco; si es prod, Cloudinary"), para que no se comporten distinto.

`multer` sigue en el medio para parsear el `multipart/form-data`, pero con
`memoryStorage` — el archivo llega como buffer y se sube tal cual con
`cloudinary.uploader.upload_stream` a la carpeta `decs/evidences`. La URL
segura (`secure_url`) que devuelve Cloudinary se guarda en `Evidence.imageUrl`,
y el `public_id` en `Evidence.imagePublicId` (hace falta para poder borrar el
archivo después con `cloudinary.uploader.destroy`).

Esto reemplaza el enfoque anterior de disco local + Railway Volume — no hace
falta montar ningún Volume para evidencias.

### Medir y limpiar el espacio en Cloudinary

`server/scripts/limpiar-cloudinary.mjs` usa las mismas variables que el
servidor, así que se corre desde la shell de Railway del servicio:

- `node scripts/limpiar-cloudinary.mjs uso`: créditos usados de la cuenta
  (almacenamiento, tráfico, transformaciones), cuánto ocupa cada carpeta de
  `decs/` y los 15 archivos más pesados. No toca nada.
- `node scripts/limpiar-cloudinary.mjs huerfanos`: lista los archivos de
  `decs/` que la base ya no usa (de más de 2 días). No toca nada.
- `node scripts/limpiar-cloudinary.mjs huerfanos --si`: los **borra** de
  Cloudinary. No se puede deshacer.

Borrar una actividad borra también los archivos de sus evidencias y su imagen
de referencia (antes quedaban en Cloudinary aunque la base ya no los usara).

### Fotos de marcación de horario (retención de 2 meses)

Marcar ENTRADA exige una foto tomada en el momento (control anti-fraude, ver
`time-entries.service.ts::createTimeEntry`) — mismo flujo de subida que las
evidencias de arriba (Cloudinary, carpeta `decs/punch-photos`, URL en
`TimeEntry.photoUrl` y `public_id` en `TimeEntry.photoPublicId`).

Para no acumular estas fotos indefinidamente, `server/src/jobs/
punchPhotoRetention.ts` corre un job diario (`node-cron`, 3am) que borra la
foto (Cloudinary + los dos campos en la fila) de toda marcación de más de
**2 meses** (`PHOTO_RETENTION_MONTHS`). **La marcación en sí nunca se
borra** — sigue siendo el registro real de horas trabajadas, fuente de
nómina/reportes; solo se limpia la evidencia fotográfica, que pasado ese
tiempo ya no le sirve a nadie para revisar nada. Mismo patrón que
`punchReminders.ts` (recordatorios de marcado): una función exportada por
separado (`deleteExpiredPunchPhotos`) para poder probarla directo en tests
sin depender del cron real, y `startPunchPhotoRetentionJob()` que solo la
programa — arranca junto con el resto de los jobs en `server.ts`.

## Despliegue del cliente en Railway

Servicio aparte en el mismo proyecto de Railway, desde este mismo repo con
**Root Directory** `client`. Railpack detecta Vite, corre `vite build` y
sirve `dist/` como sitio estático con fallback a `index.html` para las
rutas de `react-router-dom` (no necesita `vercel.json`). Igual que en
Vercel, `VITE_API_URL` y `VITE_VAPID_PUBLIC_KEY` salen de
`client/.env.production`. La dirección del servicio tiene que estar en
`CORS_ORIGIN` del backend.

Al cambiar la dirección de la app, cada usuario vuelve a instalarla,
iniciar sesión y activar las notificaciones (todo eso es por dirección), y
conviene que nadie tenga evidencias pendientes en la cola del teléfono
(también es por dirección).

## Despliegue en Vercel (cliente, mientras dura el cambio)

Vercel despliega **solo `/client`**, automáticamente en cada push a `main`
(integración de Vercel con el repo de GitHub — no hay workflow en
`.github/`, el trigger vive del lado de Vercel). Confirmado en uso real:
varios fixes del historial (cookie de refresh cross-site entre Vercel y
Railway, service worker quedándose en un bundle viejo tras un deploy)
solo se detectaron y confirmaron probando la app ya desplegada en
producción, no en local.

- **Root Directory**: `client`
- `client/vercel.json`: rewrite de todas las rutas a `index.html`,
  necesario para que las rutas de `react-router-dom` no den 404 al
  recargar o entrar directo (ej. `/dashboard`).
- `client/.env.production`: `VITE_API_URL` apunta al backend de Railway —
  Vite lo carga automáticamente en `vite build` (modo `production`, que es
  el que corre Vercel).
- La clave pública VAPID en `.env.production` (`VITE_VAPID_PUBLIC_KEY`)
  debe ser exactamente el mismo par que `VAPID_PUBLIC_KEY`/
  `VAPID_PRIVATE_KEY` del backend en Railway (ver tabla de variables de
  entorno del servidor más arriba).

## PWA (app instalable)

`client/` usa [`vite-plugin-pwa`](https://vite-pwa-org.netlify.app/) (config
en `client/vite.config.ts`) con `registerType: 'autoUpdate'`: el service
worker se actualiza solo en cada visita, sin pedirle nada al usuario.

**Estrategia `injectManifest`** (no `generateSW`): el service worker es
propio (`client/src/sw.ts`), no autogenerado, porque necesita manejar el
evento `push` para mostrar notificaciones — `generateSW` no permite agregar
listeners personalizados. `sw.ts` hace `precacheAndRoute` del app shell
(igual que antes) más el fallback de navegación SPA, y agrega los listeners
`push`/`notificationclick`.

**Qué cachea y qué no**: solo el *app shell* (el JS/CSS/HTML/imágenes que
emite `vite build`). Las respuestas de `/api/*` **nunca** se cachean —
esos datos cambian todo el tiempo y servir una versión vieja desde caché
sería peor que no tener PWA. Como además el backend vive en otro origen
(Railway) que el cliente, el service worker ni siquiera intercepta esas
llamadas por construcción.

### Notificaciones push

Implementadas con [`web-push`](https://github.com/web-push-libs/web-push)
(VAPID) — ver variables de entorno arriba. Piezas:

- `server/src/modules/push/`: `POST /api/push/subscribe` (cualquier
  autenticado) guarda `endpoint`/`p256dh`/`auth` del dispositivo actual
  (`PushSubscription`, upsert por `endpoint` — resuscribirse actualiza en
  vez de duplicar).
- `server/src/jobs/punchReminders.ts`: corre cada 5 minutos (`node-cron`,
  dentro del mismo proceso — Railway mantiene el contenedor siempre activo).
  Si la hora actual (`America/Aruba`) cae en `morningWindow` o
  `afternoonWindow` (`CompanySettings`), busca `TRABAJADOR_CAMPO` a quienes
  les falte la marcación correspondiente hoy y les manda un recordatorio —
  una sola vez por ventana por día (`PunchReminderLog` lleva la cuenta).
- Cliente: al hacer login como `TRABAJADOR_CAMPO`, pide permiso de
  notificaciones (no bloquea el login si se niega) y si se concede, suscribe
  y registra el push (`client/src/utils/pushSubscription.ts`).

**Probar el envío real de push necesita Chrome de verdad, no el Chromium que
trae Playwright/Puppeteer por defecto** — ese Chromium genérico no tiene las
claves de Google horneadas que requiere `pushManager.subscribe()` y falla
siempre con `AbortError: push service not available`. Para pruebas
automatizadas, lanzar con `channel: "chrome"` (o probar a mano en Chrome de
escritorio).

### Ícono

`client/public/pwa-192x192.png`, `pwa-512x512.png` y `apple-touch-icon.png`
son el logo real de DECS (ya no el placeholder de la "D" sobre navy de las
primeras versiones). Es un wordmark horizontal recortado a cuadrado con las
letras llegando casi hasta el borde, así que **no** está declarado como
ícono "maskable" en el manifest — Android lo recortaría en círculo y se
comería partes de la "D" y la "S". Si en algún momento se genera una versión
del logo con margen de zona segura, ahí sí vale la pena agregar esa variante
al array `icons` en `vite.config.ts`.

### Probar la instalación

El dev server normal (`npm run dev`) **no** activa el service worker igual
que producción — hay que probarlo con el build real:

```bash
cd client
npm run build
npm run preview   # sirve dist/ tal como quedaría en producción
```

Abrí la URL que imprime `vite preview` en Chrome/Edge de escritorio o en un
celular Android — debería aparecer el ícono de instalar en la barra de
direcciones (desktop) o el banner "Agregar a pantalla de inicio" (Android).
En iOS Safari no hay prompt automático: se instala manual desde Compartir →
"Agregar a inicio".

## Pendiente

- **Campo de materiales necesarios en el formulario de actividad**
  (`ProjectDetailPage.tsx`, forms de crear/editar actividad): elegir ítems
  del catálogo de inventario + cantidad estimada para esa actividad. Depende
  de un vínculo Activity ↔ InventoryItem que todavía no existe en el schema
  — el módulo de inventario (`InventoryItem`, `MaterialRequest`,
  `ToolAssignment`, `ToolIncidentReport`) ya está construido y en uso
  (`/inventory`, `/material-requests`, `/tool-assignments`,
  `/tool-incidents`, más `/my-tools` y `/request-materials` del lado del
  trabajador), pero ninguno de esos modelos referencia todavía una
  actividad puntual.
