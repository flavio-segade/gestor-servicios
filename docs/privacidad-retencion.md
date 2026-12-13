# Política de retención y eliminación de boletas

Estado: controles implementados, publicados y verificados en Render y Supabase el 13 de diciembre de 2026. Las condiciones de respaldos y de proveedores externos conservan los límites indicados en este documento.

## Finalidad y fundamento

Las imágenes y documentos se utilizan únicamente para extraer los datos necesarios para la gestión que solicita la persona. No se conservan como archivo documental ni se utilizan para entrenar modelos propios.

El artículo 4 de la Ley 25.326 exige datos pertinentes y no excesivos y su destrucción cuando dejan de ser necesarios. Los artículos 9 y 10 establecen obligaciones de seguridad y confidencialidad. La ley no fija un plazo universal de conservación de fotos de facturas. Los plazos siguientes son decisiones de diseño basadas en la finalidad del tratamiento.

Fuente oficial: https://www.argentina.gob.ar/normativa/nacional/ley-25326-64790/actualizacion

## Originales, miniaturas y copias temporales

- Retención persistente del archivo original: cero días. No guardar imágenes, PDF, DOCX, miniaturas o representaciones Base64 en la base, almacenamiento de objetos, registros técnicos, repositorio ni respaldos.
- Servidor: procesar en memoria y liberar los recursos al terminar la lectura, al fallar o al cancelar. Aplicar un plazo máximo total de dos minutos por lectura, incluyendo conversiones y llamadas externas. Al vencer, cancelar el procesamiento y liberar recursos.
- Navegador: conservar la vista previa solo mientras la persona carga y revisa el documento. Al aceptar los datos, reemplazar o quitar el archivo, cerrar sesión o abandonar la gestión, eliminar referencias al archivo, texto OCR y vista previa, y revocar su URL temporal. No guardar estos contenidos en localStorage, IndexedDB o cachés del service worker.
- Los buffers que controla la aplicación se sobrescriben cuando resulta posible. Esto no garantiza un borrado físico inmediato de todas las copias en memoria, por las características del navegador, Node.js y sus bibliotecas.
- Si una dependencia futura exige archivos en disco, utilizar un directorio privado con nombres aleatorios y vencimiento máximo de quince minutos. Eliminar en la salida normal y en los errores. Agregar un barrido al inicio y cada cinco minutos para recuperar archivos huérfanos. Esta modalidad requiere implementación y pruebas antes de habilitarse.

## Información derivada y respaldos

La eliminación de la foto no elimina los datos personales extraídos. Conservar solamente empresa, referencia de cuenta, importe, moneda, vencimiento y los datos estrictamente necesarios del resultado de la operación. No conservar el texto OCR completo ni domicilios o identificadores adicionales que la gestión no necesite.

En el piloto, los borradores sin operación asociada vencen a las veinticuatro horas desde su creación. El historial de operaciones resueltas vence a los noventa días desde la operación. La purga elimina primero los registros dependientes y luego su factura dentro de una transacción. Se preservan las operaciones pendientes, con estado desconocido o con datos de estado ilegibles, para resolverlas antes de aplicar la eliminación. Una factura antigua con una operación reciente también se conserva.

El proceso se ejecuta al arrancar, antes de aceptar solicitudes, y cada cinco minutos mientras la instancia permanece activa. Por tanto, el vencimiento define cuándo el registro es elegible: su eliminación ocurre en el siguiente barrido, normalmente dentro de cinco minutos. Si el alojamiento está suspendido, se ejecuta al próximo arranque o al recuperar la ejecución. No hay un servicio externo que garantice la ejecución mientras la aplicación está detenida. Los fallos se registran sin contenido personal y el siguiente intervalo vuelve a intentar la tarea. Las operaciones pendientes deben revisarse para evitar su conservación indefinida.

Antes de utilizar pagos reales, revisar los plazos frente a las obligaciones aplicables y a la finalidad del historial. La implementación realiza eliminación lógica mediante SQL; no acredita una sobrescritura física de páginas, WAL o soportes del proveedor.

Las fotos originales quedan excluidas de respaldos porque la ruta de lectura no las persiste. Para respaldos de datos derivados, documentar primero el mecanismo y la retención efectivamente disponibles en el proveedor. No prometer una eliminación completa mientras subsistan copias recuperables. El arranque reaplica los plazos de retención a una base restaurada antes de habilitar el acceso. Las supresiones individuales anteriores al vencimiento necesitarían un registro externo de supresiones y un procedimiento de restauración, todavía no implementados. No se verificó una política de expiración de respaldos de Supabase en esta revisión.

## OCR o IA externos

Antes de transmitir una boleta, informar el proveedor, finalidad, datos enviados y condiciones de conservación. Verificar las condiciones de tratamiento y transferencia internacional aplicables. La aceptación de la persona no sustituye esa revisión.

La aplicación no puede garantizar por sí sola la purga en un servicio externo. Documentar el plazo real del proveedor y su mecanismo de eliminación. Si las condiciones no son compatibles con la política, mantener la lectura local o utilizar documentos ficticios y anonimizados durante las pruebas. La configuración de una clave de API no demuestra que estos requisitos estén cumplidos.

## Derechos, responsables y evidencia

Informar un canal de contacto verificable y la identidad del responsable del tratamiento antes de publicar la política. Atender las solicitudes de rectificación o supresión que correspondan dentro del plazo máximo de cinco días hábiles previsto en el artículo 16, previa verificación proporcionada de identidad. Documentar las excepciones legales aplicables, si existen.

Lucio coordina la revisión de seguridad y de proveedores. Eliana supervisa los controles del backend y la base. Flavio supervisa la eliminación de vistas previas y los avisos al usuario. Esta distribución académica no reemplaza la identificación del responsable legal.

El proceso emite únicamente el evento técnico, fecha y cantidades por categoría, incluidas las operaciones pendientes conservadas. El evento de fallo no incluye la excepción ni contenido del documento. No registra imágenes, texto OCR, números de cuenta, identificadores de usuarios ni nombres de archivo aportados por usuarios.

## Controles observados y pendientes

En el código revisado, las imágenes se procesan con buffers en memoria y existen bloques de limpieza. La ruta de lectura guarda campos y metadatos de lectura en `invoices`, sin incluir el archivo original ni el texto OCR completo. El frontend revoca las URL de vista previa al reemplazarlas o desmontarse. Estos mecanismos reducen la persistencia de originales.

Implementado: cada lectura de archivo se ejecuta en un proceso separado, con límite total de dos minutos. Ante éxito, error, vencimiento o cancelación se termina el proceso y se espera su cierre antes de liberar el turno de lectura. La desconexión del navegador cancela el procesamiento. Las dos rutas de carga de archivos, actual y heredada, utilizan el mismo mecanismo. El navegador dispone de un botón para cancelar; al aceptar los datos elimina archivo, vista previa y texto OCR. Nueva gestión e ingreso al historial descartan el documento. Al cerrar sesión se desmonta el asistente y se cancela la lectura. La vista previa también se revoca al reemplazar el archivo.

Implementado: purga transaccional de borradores vencidos, historial resuelto y consultas antiguas, con índices de vencimiento. En PostgreSQL el proceso utiliza bloqueo transaccional y bloquea las facturas candidatas, compartiendo el orden de acceso con la confirmación de operaciones. En SQLite las transacciones se serializan. No se crean archivos temporales de boletas en disco, por lo que no se habilita un directorio ni un barrido de archivos huérfanos.

Verificado en Render/PostgreSQL: despliegue del código, migración, barrido al inicio, barrido periódico y eliminación/conservación de los seis casos ficticios detallados abajo. Pendiente externo: la configuración de respaldos y la retención de registros del alojamiento y las condiciones de conservación del OCR externo. Pendiente organizativo: canal de derechos, identidad del responsable y procedimiento de restauración para supresiones individuales.

## Pruebas reproducibles

Ejecutar `npm run test:retention` desde la raíz del proyecto con Node.js 24. La prueba crea una base SQLite aislada y documentos ficticios, y elimina su directorio al finalizar. No utiliza la base local del usuario, Supabase ni un proveedor de IA.

Resultado: 33 comprobaciones satisfactorias. Incluyen límites de veinticuatro horas y noventa días, borradores recientes, estados pendientes y desconocidos, operaciones recientes sobre facturas antiguas, historial heredado, repetición y concurrencia de la purga, rollback ante un fallo y barrido al inicio. También verifican rechazo, tiempo agotado, cancelación, exclusión de lecturas simultáneas, lectura real de PDF y OCR de una imagen ficticia, la ruta de guardado sin original ni texto OCR completo y ausencia de archivos de boletas en el directorio de datos.

El endpoint de salud `/api/health` informa la política activa y `retention.lastSuccessfulRunAt`, fecha de la última purga terminada correctamente. No expone documentos, usuarios, cantidades eliminadas ni credenciales. Para verificar PostgreSQL, comprobar `database: "postgres"` y una fecha de ejecución posterior al despliegue. Esta evidencia demuestra ejecución del proceso contra la base configurada; la comprobación de eliminación y conservación de casos concretos requiere registros ficticios controlados en esa misma base.

La regresión general pasó para lectura PNG/PDF/DOCX, comprobantes privados, aislamiento de cuentas, confirmación concurrente, escenarios de pago y recuperación de contraseña. También pasaron las pruebas de respuestas HTTP y extracción de campos. La interfaz compila con TypeScript y Vite.

Verificación adicional en navegador con cuenta y factura ficticias: carga de imagen, lectura OCR, cancelación con desaparición de la vista previa, aceptación sin foto ni texto OCR, regreso al paso anterior manteniendo editables los campos extraídos, descarte al entrar al historial y cierre de sesión durante una lectura. En los estados posteriores se comprobó la ausencia de la imagen y del control de texto OCR en el documento visible. Esto comprueba la interfaz; no es una medición de sobrescritura física de memoria.

Para repetir la comprobación visual, compilar y ejecutar `node --experimental-strip-types scripts/retention-ui-test-server.mjs`. Abrir `http://127.0.0.1:14318` y utilizar la cuenta ficticia `privacy-ui@example.invalid` con contraseña de prueba `Prueba-local-2030`. El entorno solo escucha en localhost y crea una base aislada. Usar la factura ficticia del enlace de la aplicación. Escribir `stop` en la terminal para detenerlo y eliminar su directorio temporal. Estas credenciales son públicas de prueba y no corresponden a la aplicación real.

## Evidencia de despliegue e integración real

El commit funcional [8540016](https://github.com/flavio-segade/gestor-servicios/commit/8540016a3adf2e8b8b9576ae0eac70db3abb921e) se publicó en `master`. Render confirmó el despliegue automático en estado Live, con una compilación de 40,2 segundos. La aplicación pública es https://gestor-servicios.onrender.com.

La consulta de `gestor_servicios.schema_migrations` en Supabase confirmó la migración `006`, aplicada a las `2026-12-13T17:52:21.422Z`. El endpoint público de salud confirmó `database: "postgres"` y la primera ejecución de retención a las `17:52:21.491Z` del mismo día.

Se crearon seis facturas ficticias a las `2026-12-13T17:58:56.178937Z`, asociadas únicamente al identificador técnico `retention-check-8540016`. La cuenta está inhabilitada para autenticación práctica: requiere verificación que no se emitió y su hash no tiene una contraseña conocida. No se utilizaron identidades, boletas, medios de pago ni operaciones reales. Antes del barrido se comprobó que existían las seis facturas y sus cuatro operaciones asociadas.

El barrido periódico terminó correctamente a las `2026-12-13T18:02:21.577Z`. La consulta posterior en Supabase devolvió `passed = true` para los seis casos:

- `expired-draft`: borrador de 25 horas eliminado.
- `expired-terminal`: factura y operación resuelta de 91 días eliminadas, respetando las dependencias.
- `fresh-draft`: borrador reciente conservado.
- `preserved-pending`: factura y operación pendiente de 91 días conservadas.
- `preserved-unknown`: factura y operación con estado desconocido conservadas.
- `preserved-recent-action`: factura de 91 días con una operación de una hora conservada.

La eliminación fue realizada por el proceso de la aplicación desplegada, sin ejecutar una eliminación manual de las filas de prueba. Los casos conservados permanecen aislados bajo la cuenta ficticia como evidencia de integración. No aparecen en el historial de cuentas reales. La limpieza posterior de estas evidencias debe limitarse a ese identificador técnico y coordinarse como mantenimiento; no forma parte de la purga de operaciones pendientes.

Los archivos `scripts/retention-supabase-fixtures.sql` y `scripts/retention-supabase-check.sql` contienen la preparación reproducible y la consulta de verificación. Ejecutar la preparación solo una vez por prueba: volver a ejecutarla después del barrido recrearía los casos eliminados. La consulta de verificación es de solo lectura y no consulta cuentas reales.

`node scripts/verify-public-retention.mjs` comprueba la aplicación publicada y su última ejecución. Admite una fecha ISO como argumento para esperar hasta dos minutos una ejecución posterior a esa fecha. Esta consulta pública complementa la comprobación de filas en Supabase; no la reemplaza. Todos los horarios de esta evidencia están expresados en UTC.

## Criterios de aceptación

1. Tras una lectura exitosa, fallida o cancelada, no aparecen originales, Base64 ni texto OCR en base, disco, logs o repositorio.
2. Confirmar datos, reemplazar el documento, abandonar la gestión o cerrar sesión elimina la vista previa y las referencias temporales del navegador.
3. Una lectura que excede dos minutos cancela el trabajo subyacente y libera sus recursos.
4. Con un reloj de prueba, el proceso elimina borradores vencidos sin borrar operaciones activas y aplica la retención del historial.
5. Si se habilita almacenamiento temporal, un archivo huérfano vencido se elimina en el siguiente barrido o inicio.
6. Una restauración reaplica las supresiones. Las pruebas utilizan documentos ficticios y evidencias sin datos personales.
