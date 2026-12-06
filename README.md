# Gestor de servicios

Proyecto de la segunda entrega del trabajo práctico de Inteligencia Artificial para Programadores. La aplicación permitirá consultar y gestionar servicios desde una interfaz sencilla. El primer recorrido de desarrollo será preparar y seguir una solicitud de baja de una línea móvil de Movistar.

Esta carpeta contiene la organización inicial del código y las decisiones que guiarán su implementación. Todavía no contiene una aplicación ejecutable. El canal para tramitar bajas de Movistar desde una aplicación externa sigue pendiente de verificación.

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
| Datos | PostgreSQL | Relacionar usuarios, servicios y solicitudes, controlar unicidad y actualizar estados en transacciones. Verificar el aislamiento entre usuarios. |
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

Los commits reflejarán trabajo realizado y comprobado. Publicar el repositorio requerirá revisar secretos y datos personales antes de subirlo. Esta inicialización no crea un repositorio Git ni publica servicios.

## Verificación del primer hito funcional

- Una persona entra y solo ve sus servicios y gestiones.
- Puede revisar el número antes de preparar la baja.
- Dos confirmaciones de la misma intención conservan una solicitud.
- Tras una pérdida de conexión, el historial recupera la gestión existente.
- Una solicitud preparada se muestra con ese estado.
- La app solo muestra enviada o confirmada con evidencia correspondiente del canal.
- Los logs excluyen documentos, credenciales e identificadores personales completos.

La inicialización no incluye instalación de dependencias, selección de versiones, ejecución de pruebas ni integración externa. Esas decisiones se concretarán al configurar el primer módulo ejecutable.
