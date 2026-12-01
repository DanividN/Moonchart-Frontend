# Mooncharts Frontend (`charts-front`)

Editor web de charts musicales compatible con **Clone Hero / Moonscraper** para guitarra, bajo, batería y vocales, construido con React 18, TypeScript, Vite, Zustand, Tailwind CSS y Web Audio API.

## Requisitos

- Node.js `>= 18` (recomendado `20 LTS`)
- `npm`
- *(Opcional)* Backend **FastAPI + Celery (Demucs/Madmom)** para separación de stems y generación asistida por servidor.

## Instalación y ejecución local

```bash
npm install
cp .env.example .env
npm run dev
```

La aplicación queda disponible en `http://localhost:3300`.

## Scripts disponibles

| Comando | Descripción |
| :--- | :--- |
| `npm run dev` | Inicia el servidor de desarrollo Vite en el puerto `3300`. |
| `npm run build` | Ejecuta `tsc` y genera el bundle de producción en `dist/`. |
| `npm run preview` | Previsualiza el build de producción localmente. |
| `npm run lint` | Ejecuta ESLint sobre `ts`/`tsx` con `--max-warnings 0`. |
| `npm test` | Ejecuta la suite de tests unitarios con Vitest (`vitest run`). |
| `npm run test:watch` | Ejecuta Vitest en modo interactivo/watch. |

## Variables de entorno

Ver [`.env.example`](.env.example):

- `VITE_API_URL`: URL base de la API FastAPI (por defecto `http://localhost:8000/api/v1`).
- `VITE_HEALTH_URL`: URL explícita opcional para el healthcheck del header. Si se omite, el cliente verifica `${VITE_API_URL}/health`, `/health` y `/openapi.json`.
- `VITE_DEV_PROXY_TARGET`: Target opcional del proxy de Vite para rutas `/api` en desarrollo.

## Funcionalidades principales

- **Editor Canvas 2D:** Colocación y edición de notas (`strum`, `hopo`, `tap`, `open`, `kick_pedal`), frases (`star_power`, `solo`), sustains arrastrables, selección múltiple por caja, minimapa y forma de onda real del audio decodificado.
- **BPM editable y Undo/Redo:** Control directo de tempo (`20–400 BPM`) en la cabecera e historial de deshacer/rehacer (`Ctrl+Z` / `Ctrl+Y`).
- **Importación y exportación Clone Hero:**
  - Importación de archivos `.chart` existentes (`[Song]`, `[SyncTrack]`, `[Events]`, pistas `Single`, `DoubleBass` y `Drums`).
  - Exportación en `.zip` listo para Clone Hero con `notes.chart`, `song.ini`, `album.png` (redimensionado a `512x512`), `video.*` y `song.*`.
- **Análisis DSP Offline y Backend IA:**
  - **DSP Offline:** Detección local de transientes RMS en el navegador (`Analizar localmente (DSP Offline)`) sin requerir backend.
  - **Backend FastAPI + Celery:** Subida de audio maestro/stem, polling de jobs y mezcla multitrack de stems. El header muestra el estado real de conectividad mediante healthcheck automático cada 15 s.

## Contrato esperado del Backend (FastAPI)

| Método | Ruta | Uso |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` (o `/health`, `/openapi.json`) | Verificación de conectividad y estado del pipeline (`pipeline_ready` / `celery_ready`). |
| `POST` | `/api/v1/audio/upload` | Subida del audio maestro (`multipart/form-data`, campo `file`). |
| `POST` | `/api/v1/audio/upload-stem` | Subida del stem aislado (`multipart/form-data`, campo `file`). |
| `POST` | `/api/v1/audio/process` | Inicia procesamiento Celery (`job_type`, `options.bpm`, `options.is_isolated_stem`). |
| `GET` | `/api/v1/audio/jobs/{jobId}` | Consulta de estado (`pending`, `processing`, `completed`, `failed`) y `result_data.notes`. |
| `GET` | `/api/v1/audio/download/stem/{jobId}/{stemName}` | Descarga de stems (`vocals`, `guitar`, `bass`, `drums`, `song`). |

## Docker

Construir la imagen de producción (Nginx sirviendo `dist/`):

```bash
docker build -t charts-front:latest \
  --build-arg VITE_API_URL=http://localhost:8000/api/v1 .
```

Ejecutar el contenedor exponiendo el puerto `3300`:

```bash
docker run --rm -p 3300:80 charts-front:latest
```

> Si ejecutas el frontend y el backend detrás de un mismo dominio/puerto en Docker Compose, configura `VITE_API_URL=/api/v1` al construir la imagen y añade un bloque `location /api/` en `nginx.conf` apuntando al servicio del backend.
