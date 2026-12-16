# Lectura de facturas con Gemini

## Activación

El lector local continúa siendo el predeterminado. En Render, servicio gestor-servicios, Environment, configurar únicamente en el servidor:

- DOCUMENT_READER=gemini
- GEMINI_API_KEY: clave del proyecto de Google AI Studio, introducida directamente como secreto.
- GEMINI_MODEL: identificador exacto de un modelo disponible para esa clave que admita imágenes y salida JSON estructurada. No se impone un modelo ni se garantiza una cuota gratuita.

Guardar y desplegar una versión que contenga esta integración. No usar variables VITE_* para estas credenciales. Quitar DOCUMENT_READER o establecerlo en local permite volver al OCR local tras reiniciar.

Para desarrollo se pueden definir las mismas variables en el entorno de la terminal antes de npm start. El archivo .env.example es documentación: no se carga automáticamente. No guardar ni versionar claves en él.

## Recorrido

El catálogo autenticado informa proveedor, disponibilidad y necesidad de autorización; nunca la clave. Al cargar un archivo, la interfaz informa que el contenido se enviará a Google y exige confirmar que es ficticio o anonimizado sin datos personales ni confidenciales. Cambiar de archivo o abandonar la gestión elimina esa confirmación. El backend vuelve a exigirla antes de llamar al proveedor. La carga manual sigue disponible aunque falte configuración o cuota.

El servidor reencodifica JPG/PNG sin metadatos, convierte hasta tres páginas PDF a imágenes y extrae texto de DOCX validado. Envía el contenido mediante generateContent con esquema JSON. El total máximo original sigue siendo 4 MB. La llamada tiene plazo de 30 segundos, no reintenta y limita la respuesta a 64 KB. El proceso aislado mantiene el límite global de dos minutos y termina cuando se cancela la lectura.

Se proponen empresa detectada, cuenta, total impreso, moneda y primer vencimiento. Se validan formato, importe, calendario y correspondencia básica entre candidato y cita. Estas citas provienen del mismo modelo: no son verificación independiente ni garantizan exactitud. La revisión humana sigue siendo obligatoria. Si la empresa difiere de la elegida, se bloquea la propuesta para corregir la selección.

El modelo no obtiene herramientas ni ejecuta pagos, consulta deuda vigente o sigue instrucciones contenidas en la boleta. El resultado no modifica el alcance simulado de la aplicación.

## Privacidad y retención

Google indica que los servicios gratuitos pueden utilizar entradas y salidas para mejorar productos y pide no enviar datos personales, sensibles o confidenciales. Por eso el piloto gratuito se limita a facturas ficticias o anonimizadas. La casilla no sustituye la anonimización, las obligaciones del responsable ni la verificación de condiciones del proveedor.

La política de purga local no elimina copias ni logs del proveedor. Para documentos reales identificables se debe resolver previamente la modalidad y condiciones de tratamiento externas, además de informar a los usuarios. No se habilitó facturación ni se hicieron envíos reales durante las pruebas automatizadas.

El backend registra proveedor, modelo, duración y tokens informados por Google. No registra documento, citas, correo, cuenta ni clave. En la base solo se persisten campos propuestos y metadatos de lectura; las citas quedan transitoriamente en la interfaz y se descartan con el borrador. Los plazos de borradores e historial mantienen la política existente.

## Comprobaciones

- npm run build
- npm run test:gemini
- npm run test:retention
- node scripts/smoke-test.mjs

Las pruebas de Gemini usan transporte simulado y documentos sintéticos: consentimiento, configuración incompleta, propuesta válida, evidencia insuficiente, fecha inválida, HTTP 401/403/404/429/500, HTML, respuesta grande, timeout, corte por límite de tokens y denegación en el proceso aislado. No prueban calidad del modelo real ni disponibilidad de cuota.

Prueba de conexión pendiente: configurar las tres variables, desplegar y cargar factura-ejemplo.png. Verificar campos, citas y evento document_read con métricas de proveedor. Después probar un rechazo y la carga manual. Ninguna de estas acciones realiza un pago real.

Fuentes oficiales consultadas el 16/12/2026:
- https://aistudio.google.com/docs/terms
- https://aistudio.google.com/docs/structured-output
