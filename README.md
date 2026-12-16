# Gestor de servicios

La preparación del despliegue gratuito con PostgreSQL está documentada en [docs/deployment.md](docs/deployment.md). El archivo `render.yaml` configura el servicio web; la base persistente y sus secretos se conectan desde Supabase y Render. El modo local mantiene SQLite.

Proyecto de la segunda entrega del trabajo práctico de Inteligencia Artificial para Programadores. La aplicación permitirá consultar y gestionar servicios desde una interfaz sencilla. El primer recorrido de desarrollo será preparar y seguir una solicitud de baja de una línea móvil de Movistar.

El piloto local ya permite crear una cuenta, ingresar, indicar una referencia de línea, consultar la ayuda pública oficial de Movistar y recuperar esa consulta desde un historial privado. El canal para tramitar bajas de Movistar desde una aplicación externa sigue pendiente de verificación.

## Ejecutar el piloto local

Requiere Node.js 24 o posterior. En una instalación nueva, ejecutar `npm install`. El archivo `package-lock.json` fija las dependencias utilizadas. En este equipo, `scripts/start-local.ps1` selecciona el runtime Node 24 disponible, comprueba TypeScript, compila la web e inicia el servidor. También se puede usar `npm run build` y `npm start` con Node 24 en el PATH.

Abrir `http://127.0.0.1:4317`. Crear una cuenta con correo y una contraseña de al menos diez caracteres. En este piloto el correo funciona como identificador local, sin verificación por correo. Elegir Telefonía móvil, Movistar y una referencia de línea. Se puede usar un alias de prueba. La consulta envía al prestador una petición pública fija a su página de ayuda. La referencia de línea permanece en la base local.

El servidor escucha solo en loopback. Guarda usuarios, sesiones y consultas en `.local-data/gestor.sqlite`, excluido de Git. La contraseña se deriva con scrypt y un salt aleatorio. La sesión usa una cookie HttpOnly y SameSite Strict. El backend verifica el origen de solicitudes POST, aplica límites de frecuencia y filtra el historial por usuario. La cookie local usa HTTP y deberá usar HTTPS con Secure antes de un despliegue público.

## Qué se comprobó

- TypeScript y build de producción de Vite completados.
- Registro de usuario y consulta autenticada devuelven HTTP 201.
- La consulta a la fuente pública de Movistar devolvió información verificable durante la prueba.
- El historial conserva la consulta del usuario y otra cuenta obtiene su historial vacío.
- Una contraseña incorrecta devuelve HTTP 401.

Esta ejecución registra una consulta de información. La app no consulta la cuenta de Movistar, no verifica una factura ni envía una baja. La información se extrae con reglas determinísticas de una fuente fija y permitida. La inferencia con un LLM, la lectura de PDF y la ejecución de trámites siguen pendientes. El recorrido principal ahora permite subir una imagen y leerla mediante OCR local. Si la fuente deja de responder o cambia, el resultado queda marcado como no disponible.

## Decisión de persistencia del piloto

SQLite permite ejecutar el piloto hoy sin instalar un servidor de base de datos adicional. Usa consultas parametrizadas, restricciones y persistencia en disco. PostgreSQL permanece como candidato para el despliegue multiusuario. La migración deberá separar la capa de acceso y revisar concurrencia, respaldos y operación.

## Factura y confirmación de prueba

El recorrido principal permite subir una imagen PNG/JPEG, leer su texto con OCR local y corregir prestador, cuenta, total, moneda y vencimiento antes de simular un pago. No cobra dinero, no consulta deuda real y no genera una acreditación del prestador. La fecha y el importe se interpretan del texto aportado, cuya veracidad no está comprobada. La confirmación repetida de la misma factura conserva el mismo pago de prueba y el historial se filtra por usuario.

`GET /api/ai/status` comprueba el servicio Ollama y sus modelos. Durante la verificación Ollama respondió con una lista vacía. El adaptador LLM permanece sin modelo configurado. La lectura de imágenes usa Tesseract.js con datos de idioma español instalados como dependencia local. No se descargan modelos en cada consulta ni se envían imágenes a un proveedor externo. No se activó un servicio de pago.

El adaptador está preparado para `OLLAMA_MODEL` o un proveedor remoto compatible con `chat/completions`, configurado con `AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL` y `AI_API_KEY` en el servidor. El archivo `.env.example` documenta esas opciones y no se carga automáticamente. Las credenciales nunca se entregan al navegador. Una configuración de nube deberá confirmar cuota gratuita y política de datos antes de activarse. Para esta prueba usar exclusivamente texto sintético.

Una respuesta de IA debe ser JSON con cuatro campos respaldados por subcadenas literales del documento. El backend valida el total, la moneda y la fecha. La solicitud tiene tiempo máximo de 40 segundos y no reintenta automáticamente. Un fallo se informa sin presentar el resultado como inferencia exitosa. Los logs de análisis guardan modo y métricas disponibles, sin texto de factura ni credenciales.

Pruebas de este bloque: build, lectura de ARS 12.500 en 1.250.000 centavos, confirmación simulada y reintento con el mismo identificador, historial de un pago, historial vacío en otra cuenta, rechazo de factura ajena con 404 y entrega HTTP 200 de HTML y JavaScript. La inferencia real sigue bloqueada hasta configurar un modelo local o una credencial y modelo remoto autorizados.

El despliegue cloud sigue pendiente. El código está publicado en GitHub. La producción exige DATABASE_URL y usa PostgreSQL. La conexión Supabase y la permanencia después de un redespliegue todavía requieren prueba con credenciales configuradas en servidor. Ollama en loopback no será accesible desde Render.

## Organización del código

```text
gestor-servicios/
  apps/
    web/src/                 Interfaz web para celular
    api/src/                 Backend y adaptadores de proveedores
  packages/
    contracts/src/           Tipos compartidos del intercambio de datos
  database/
    migrations/              Cambios versionados de PostgreSQL
  README.md                  Arquitectura, alcance y próximos hitos
```

La documentación que explica el código pertenece a este proyecto. Los informes de entrega, PDF, capturas de evaluación y anexos se guardan en `C:/Users/flavio/.codex/documentos/cowork-2027-pagos-multiservicio/`.

## Decisión técnica inicial

| Área | Elección inicial | Motivo y validación pendiente |
| --- | --- | --- |
| Frontend | React y TypeScript | Componentes reutilizables para formularios y estados de gestiones. Comprobar navegación por teclado, foco, lectura de pantalla y uso desde celular. |
| Backend | Node.js y TypeScript | Un mismo lenguaje facilita compartir contratos con el frontend. Backend modular con responsabilidades de acceso, servicios, gestiones e integraciones. Validar entradas y respuestas externas durante la ejecución. |
| Datos | SQLite local; PostgreSQL para evaluar en despliegue | El piloto persiste usuarios, sesiones y consultas sin un servicio adicional. La producción requiere revisar operación, concurrencia y respaldo. |
| Seguridad | Controles en frontend, backend y despliegue | El backend autoriza cada operación, valida entradas y mantiene secretos fuera del navegador. Elegir el proveedor de identidad antes de implementar el acceso. |
| IA | Adaptador reemplazable | Interpretación de información de servicios y lectura asistida de foto o PDF. Evaluar modelo local disponible y proveedor remoto con la misma tarea. Los resultados requieren validación. |
| Hosting | Pendiente de confirmar | Render es candidato del diseño previo. La elección depende del presupuesto, la base de datos y las exigencias del canal externo. |

El backend comenzará como un monolito modular. Una sola aplicación manejará los módulos internos y utilizará adaptadores para cada proveedor. Los datos de una gestión pertenecen a un usuario y el servidor comprobará esa relación en cada consulta o modificación.

## Primer recorrido funcional

1. Ingresar a la aplicación.
2. Seleccionar o registrar una línea móvil de Movistar.
3. Elegir solicitar la baja y revisar el número y el servicio afectado.
4. Confirmar la intención y conservar la solicitud preparada.
5. Cuando exista un canal autorizado verificado, enviar la solicitud y guardar su evidencia.
6. Consultar el estado en el historial. Marcar una baja como confirmada exige evidencia del prestador.

Buscar un plan más conveniente será una acción separada. La preparación de una solicitud no implica que Movistar la haya recibido. Los datos de desarrollo deberán identificarse en pantalla para que una prueba no se confunda con una gestión real.

La integración todavía debe comprobar qué identidad exige Movistar, qué autorización acepta, cómo devuelve una referencia y cómo permite recuperar el resultado. También se debe consultar a la cátedra si acepta ese canal simulado para la entrega.

## Modelo de datos a implementar

- Usuario e identidad autenticada.
- Servicio del usuario, con prestador, categoría e identificador de la línea.
- Solicitud de gestión, vinculada al usuario y al servicio.
- Eventos de seguimiento y referencias verificables del prestador.

Los estados iniciales del contrato compartido son preparada, enviada y confirmada. Durante la integración se definirán las respuestas ante rechazo, cancelación e incertidumbre. La confirmación repetida de una misma intención debe recuperar la solicitud existente. Un resultado incierto requiere consultar su referencia antes de volver a enviarla.

## Equipo humano y trabajo con IA

| Responsable de supervisión | Decisiones que valida |
| --- | --- |
| Flavio Segade | Frontend, experiencia de usuario, accesibilidad y manual. |
| Eliana Ferrero | Backend, datos, reglas e integraciones. |
| Lucio Hernandez | Seguridad, infraestructura, recuperación y costos. |

La IA escribe el código, las pruebas y la configuración. El equipo revisa los resultados, define prioridades y acepta o modifica propuestas. El trabajo se organiza con agentes por área y revisión cruzada antes de integrar cambios. Cada avance registra qué se implementó, cómo se verificó, qué corrigió la revisión y qué sigue pendiente.

## Hitos de implementación

1. Configurar repositorio y herramientas. Seleccionar autenticación y acordar los contratos. Crear commits reales conforme avance el trabajo y conservar la evidencia de decisiones desde el inicio.
2. Implementar acceso, servicios e historial con PostgreSQL y datos de desarrollo.
3. Construir y probar el recorrido de preparación de baja de Movistar móvil.
4. Evaluar la IA con una tarea concreta y medir calidad, latencia y consumo. Comprobar qué modelo local está disponible.
5. Conectar un canal autorizado si se verifica su disponibilidad. Documentar el alcance aceptado por la cátedra.
6. Desplegar, probar con un usuario real y recoger capturas, métricas y logs sanitizados para la segunda entrega.

Los commits reflejarán trabajo realizado y comprobado. Publicar el repositorio requerirá revisar secretos y datos personales antes de subirlo. El código y los commits progresivos están publicados en GitHub. El despliegue de la aplicación sigue pendiente.

## Verificación del primer hito funcional

- Una persona entra y solo ve sus servicios y gestiones.
- Puede revisar el número antes de preparar la baja.
- Dos confirmaciones de la misma intención conservan una solicitud.
- Tras una pérdida de conexión, el historial recupera la gestión existente.
- Una solicitud preparada se muestra con ese estado.
- La app solo muestra enviada o confirmada con evidencia correspondiente del canal.
- Los logs excluyen documentos, credenciales e identificadores personales completos.

Los datos y las consultas de prueba están excluidos de Git. El repositorio conserva hitos reales de desarrollo y tiene publicación remota en GitHub. Antes de publicar deberán completarse las pruebas de interfaz con usuarios, recuperación de cuenta, HTTPS y los controles operativos del despliegue.

## Imagen, OCR y simulador

La imagen se valida por MIME, firma decodificable, tamaño máximo de 4 MB y 12 megapíxeles. Sharp vuelve a codificarla sin metadatos antes de enviarla al worker OCR local. Solo se permite un OCR simultáneo, con timeout de reconocimiento de 30 segundos. Los buffers se limpian y el worker se termina al finalizar o fallar. El archivo original no se escribe en disco ni se incluye en logs.

El OCR devuelve texto real y propone campos con evidencia. Los campos que no reconoce quedan vacíos. La persona debe revisar y guardar los datos antes de confirmar. Si la lectura falla o el lector está ocupado, la interfaz comunica el motivo y ofrece carga manual explícita. El recorrido por pasos también admite PDF de hasta tres páginas y DOCX sin macros. La referencia de prueba se puede descargar en `/factura-ejemplo.png`; el SVG de origen está en `tests/fixtures/invoice.svg`.

El simulador admite medio ficticio billetera o débito y escenarios aprobada, rechazada por fondos insuficientes o pendiente por falta de confirmación. Guarda factura revisada, intento, estado y motivo. Una misma factura conserva un solo intento; cambiar medio o escenario después de confirmar devuelve conflicto. El historial permite consultar el resultado incierto sin reenviar. Ningún escenario representa una acreditación financiera real.

La prueba integral `node scripts/smoke-test.mjs` cubre imagen válida e inválida, OCR real, revisión, estados y motivos, persistencia, diez confirmaciones concurrentes, aislamiento entre cuentas, CSRF y cierre de sesión. En esta máquina, la imagen ficticia se leyó en aproximadamente 687 ms con confianza 94 y RSS observada de 171 MB al terminar. La memoria máxima y el rendimiento en Render no fueron medidos.

## Recuperar el acceso local

Ingreso y registro permiten mostrar u ocultar la contraseña. Si la olvidaste, elegí **Olvidé mi contraseña**. La respuesta no confirma si un correo está registrado. Hoy no hay transporte de correo configurado, y la pantalla lo informa sin afirmar que se envió un mensaje.

En esta computadora, desde PowerShell en la raíz del proyecto, ejecutá ` .\scripts\recover-password.ps1 `. El comando administrativo pide el correo y muestra un enlace local privado. Abrilo en el navegador para elegir y confirmar una nueva contraseña. No pegues ese enlace en chats. La autorización de este procedimiento proviene del acceso a los archivos y a la base local del equipo; no está disponible como endpoint público. No modifica la contraseña hasta que se presenta el token y se elige la nueva clave.

Los tokens contienen 32 bytes aleatorios, se guardan como hash y vencen a los 15 minutos. Un enlace nuevo invalida los anteriores para esa cuenta. Al cambiar la contraseña se consumen todos sus enlaces y se revocan todas sus sesiones, conservando facturas e historial. Las pruebas cubren expiración, reuso, concurrencia y aislamiento de otra cuenta.

Para habilitar recuperación por correo, configurar en servidor `RESEND_API_KEY` y `RECOVERY_FROM_EMAIL` con un remitente autorizado. Esa entrega no se probó ni se activó en este bloque. La API mantiene respuesta genérica y límites de frecuencia; nunca devuelve el enlace ni el token. El enlace lleva el secreto en el fragmento del navegador, que la interfaz retira antes de consultar la API.


## Recorrido por pasos y comprobantes

Después de ingresar, la aplicación permite elegir Pago, Baja o Planes y consultar el historial. A continuación se elige Agua, Luz, Gas, Telefonía móvil, Internet u Otros servicios, y una empresa compatible o una empresa ingresada a mano. La empresa elegida queda en solo lectura en el formulario.

Los adjuntos admitidos son JPG, PNG, PDF y DOCX, hasta 4 MB. Los PDF tienen un máximo de tres páginas y pueden contener texto o imágenes que se leen con OCR local. Los DOC binarios antiguos deben convertirse a PDF o DOCX. El texto se extrae localmente y los campos reconocidos son propuestas corregibles. Los campos no reconocidos se completan manualmente. Una discrepancia explícita entre la empresa del documento y la seleccionada requiere revisar la selección.

Cada gestión tiene revisión, confirmación, resultado, historial y constancia privada. La constancia se puede imprimir o guardar como PDF desde el navegador. El envío por correo requiere una cuenta verificada y transporte configurado. No se aceptan destinatarios arbitrarios. Las gestiones siguen perteneciendo a un entorno de prueba sin ejecución ante los prestadores. Los controles del escenario están agrupados en opciones de prueba y el comprobante conserva su identificación.

Las cuentas nuevas requieren verificar su correo; las anteriores conservan su acceso con verificación pendiente. Sin configurar Brevo o Resend, la aplicación no envía mensajes y ofrece un procedimiento administrativo local. Para Brevo usar MAIL_PROVIDER, BREVO_API_KEY y MAIL_FROM_EMAIL en el servidor. Ver docs/authentication.md. Nunca pegar claves ni enlaces privados en el chat ni versionarlos.

Verificaciones reproducibles: ejecutar el compilador de TypeScript y Vite; scripts/verification-test.mjs valida tokens y el contrato de correo sin envíos reales; scripts/smoke-test.mjs prueba registro y verificación, recuperación, adjuntos, las tres acciones, aislamiento de comprobantes, historial anterior y escenarios del pago. La conexión PostgreSQL real, el envío de correo real y el despliegue remoto necesitan configuración y pruebas posteriores.


## Calidad de la lectura de facturas

El lector amplía y normaliza las imágenes pequeñas antes del OCR. La extracción identifica totales etiquetados, cuentas numéricas espaciadas y vencimientos en formato ISO o día/mes/año. Prioriza un vencimiento Hasta el asociado al total y no toma las fechas de emisión, el recargo ni el último día de pago en entidades como primer vencimiento. Si encuentra valores contradictorios, deja el campo vacío para revisión. Las facturas con diseños distintos pueden requerir completar datos manualmente. La empresa se conserva desde la selección del usuario.

La puntuación del OCR orienta sobre la lectura de caracteres y no garantiza la exactitud de los campos financieros. Los importes extraídos son los impresos en el documento, no una consulta de deuda vigente al prestador. La revisión y confirmación siguen siendo obligatorias.

La regresión de extracción se ejecuta con scripts/invoice-fields-test.mjs y usa datos sintéticos. La prueba local con una imagen compartida por el equipo mejoró la lectura de ambos importes y fechas, sin incorporar esa imagen ni sus datos personales al repositorio. No acredita rendimiento ni exactitud universal en el alojamiento remoto. El parser de respuestas de la interfaz también tolera páginas HTML del proxy y muestra un error comprensible con el estado HTTP.

## Lectura online opcional

La integracion visual de Gemini, sus variables de servidor, restricciones del piloto gratuito y pruebas se documentan en [docs/gemini.md](docs/gemini.md). Sin activarla se conserva la lectura local. Las pruebas automatizadas no requieren una clave ni realizan llamadas reales.
