# Despliegue con persistencia

El repositorio incluye `render.yaml` para un servicio web gratuito. La base persistente se configura por separado en Supabase. Crear recursos y conectar credenciales requiere la cuenta del equipo. Esta preparación no crea cuentas ni activa planes de pago.

## Supabase

1. Crear un proyecto en el plan gratuito y guardar su contraseña de base de datos en un gestor de contraseñas.
2. Abrir **Connect**, seleccionar **Session pooler** y obtener la cadena PostgreSQL para el puerto 5432. Sustituir la contraseña por su versión codificada para URL si contiene caracteres reservados. Esta cadena contiene un secreto y se introduce únicamente en las variables del servidor de Render.
3. En **Database Settings**, obtener el certificado raíz de la base para configurar `DATABASE_CA_CERT` y habilitar la exigencia de SSL cuando esté disponible.
4. Usar un proyecto separado de otras aplicaciones. El primer arranque crea el esquema privado `gestor_servicios` con tablas de usuarios, sesiones, consultas, facturas y pagos simulados. La migración `001_initial.sql` se ejecuta una vez, dentro de una transacción y con bloqueo de migración. El esquema no necesita exponerse a la API pública de Supabase.

La aplicación se conecta por `pg` con un máximo de cinco conexiones y TLS con verificación de certificado. Nunca deshabilita la verificación TLS. Los certificados PEM se aceptan como texto multilínea o con `\n` literales. La conexión mantiene la aplicación de autenticación existente; esta etapa no migra usuarios a Supabase Auth.

## Render

1. Conectar el repositorio público del equipo y crear el servicio desde el Blueprint. Verificar **Free** antes de confirmar.
2. Introducir `DATABASE_URL` y `DATABASE_CA_CERT` como variables secretas del servidor. No agregarlas a GitHub ni al navegador. Render provee `PORT` y `RENDER_EXTERNAL_URL`. El servidor escucha en `0.0.0.0` en producción y usa su URL HTTPS como origen permitido.
3. El build ejecuta `npm ci --include=dev && npm run build`. El inicio usa `npm start`. El health check `/api/health` comprueba la base antes de responder correctamente.
4. Comprobar registro, acceso, consulta y pago de prueba. Reiniciar o volver a desplegar y verificar que el historial permanece. Confirmar también que una segunda cuenta no accede al historial ajeno.

Las cookies de producción incluyen `Secure`, `HttpOnly` y `SameSite=Strict`. El origen permitido proviene de una variable del servidor, sin confiar en los encabezados del cliente. Para un dominio propio, configurar `APP_ORIGIN` con la URL HTTPS exacta.

Los planes gratuitos pueden dormir o pausar recursos y tienen cuotas. Verificar que la app y la base estén activas cuando se evalúe. El modo de producción requiere PostgreSQL: el arranque falla si falta `DATABASE_URL`, evitando guardar usuarios en un disco efímero de Render.

## Comprobaciones y límites

El servidor ejecuta la [purga de retención](privacidad-retencion.md) antes de escuchar y cada cinco minutos mientras permanece activo. Los borradores vencen a las 24 horas y el historial resuelto a los 90 días. Las operaciones pendientes o con estado desconocido se conservan para conciliación. Revisar los eventos `retention_purge` y `retention_purge_failed` después de desplegar y de restaurar una base. Un alojamiento suspendido no ejecuta tareas hasta recuperar su ejecución. La prueba local reproducible es `npm run test:retention`; no sustituye la validación sobre PostgreSQL ni la revisión de respaldos del proveedor.

Verificación del 13 de diciembre de 2026: commit funcional `8540016` activo en Render, migración `006` confirmada en Supabase y seis casos ficticios verificados contra el barrido periódico real. La [evidencia de integración](privacidad-retencion.md#evidencia-de-despliegue-e-integración-real) registra horarios y resultados. `node scripts/verify-public-retention.mjs` comprueba la política y la última ejecución pública sin credenciales ni datos de usuarios.

Sin `DATABASE_URL` se conserva SQLite para el trabajo local. La creación de cuenta y sesión es transaccional. La confirmación de pago simulado usa restricciones únicas y un insert tolerante a conflictos para que confirmaciones concurrentes recuperen un solo registro. El piloto mantiene exactamente su alcance: no cobra dinero ni envía bajas.

`node scripts/smoke-test.mjs` ejecuta una regresión aislada con SQLite. La conexión PostgreSQL real y la permanencia después de redesplegar deben comprobarse cuando las variables estén disponibles. Las cuentas locales no se copian automáticamente a Supabase.

Ollama en este equipo no resulta accesible desde Render. La IA remota requiere proveedor, modelo y credencial configurados por separado, con cuota gratuita y uso de datos sintéticos acordados. Sin esa configuración el piloto informa lectura por reglas.

Referencias oficiales:

- [Conexión PostgreSQL de Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [SSL de Supabase](https://supabase.com/docs/guides/platform/ssl-enforcement)
- [Referencia de Blueprint de Render](https://render.com/docs/blueprint-spec)
