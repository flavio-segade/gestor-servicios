# Acceso, correo y comprobantes

## Verificación de cuentas

Las cuentas nuevas se crean con `registration_version = 2` y correo pendiente. El backend debe bloquear su ingreso hasta consumir un enlace de verificación válido. El enlace contiene 32 bytes aleatorios, se almacena como hash SHA-256, vence a las 24 horas y admite un solo uso. Emitir uno nuevo invalida los anteriores de la misma cuenta. Consumirlo no crea una sesión; la persona ingresa después con su contraseña.

La migración conserva las cuentas existentes con `registration_version = 1` y `email_verified_at = NULL`. Pueden seguir ingresando para conservar acceso a sus datos. La interfaz las identifica como cuentas anteriores con correo pendiente. Se requiere verificación antes de enviar comprobantes por correo. Una cuenta existente no adquiere correo verificado por el solo hecho de migrar.

## Transporte de correo

El transporte compartido para verificación, recuperación y comprobantes admite Brevo HTTPS con `MAIL_PROVIDER=brevo`, `BREVO_API_KEY`, `MAIL_FROM_EMAIL` y `MAIL_FROM_NAME` opcional en el servidor. También conserva Resend con `RESEND_API_KEY` y `RECOVERY_FROM_EMAIL`. El remitente debe estar autorizado por el proveedor. Sin configurar el transporte no se envía correo y la interfaz debe decirlo. Las respuestas de solicitud de verificación y recuperación son genéricas y no permiten conocer si un correo existe. Los enlaces y sus tokens no se devuelven por API ni se registran en logs.

El envío de comprobantes usa únicamente el correo verificado de la cuenta autenticada. El servidor debe verificar que el comprobante pertenece a esa cuenta. El endpoint no admite un destinatario elegido por el cliente.

## Prueba administrativa local

Sin transporte de correo, en esta computadora se puede ejecutar ` .\scripts\verify-email.ps1 ` desde la raíz del proyecto. El comando solicita el correo y muestra un enlace únicamente en la terminal local. La autorización proviene del acceso administrativo a los archivos y a la base del equipo. No constituye una prueba de entrega de correo ni una autenticación remota. El procedimiento no funciona en modo producción o con `DATABASE_URL` configurada.

Para recuperar una contraseña se usa el procedimiento local ya existente ` .\scripts\recover-password.ps1 `. El cambio requiere un token válido, revoca sesiones y conserva datos. Ninguna función pública permite verificar un correo o cambiar una contraseña conociendo solamente la dirección.

La entrega real de correo requiere configurar y probar el proveedor. Estos módulos no crean una cuenta del proveedor ni activan planes de pago.

## Preparar Brevo

1. Crear una cuenta del proveedor y revisar el plan elegido y sus cuotas antes de confirmar.
2. Registrar el remitente y completar la verificación solicitada por Brevo. Las condiciones de autorización y autenticación del dominio dependen del proveedor.
3. Crear una API key e introducirla directamente en las variables del servidor junto con el remitente. No enviarla por chat ni guardarla en el repositorio.

Una respuesta aceptada por la API significa que el proveedor recibió el envío; no demuestra llegada a la bandeja del destinatario. El backend usa timeout de diez segundos, sin reintentos automáticos ni mensajes con secretos en logs.

[API transaccional de Brevo](https://developers.brevo.com/reference/send-transac-email) y [remitentes autorizados](https://developers.brevo.com/docs/getting-started-with-senders-and-domains).
