# Cámara Plenaria — Sistema de votación parlamentaria

Versión completa: incluye las cuatro entregas.

## 1. Base de datos (una sola vez)

1. En Supabase abre **SQL Editor → New query**.
2. Pega todo el contenido de `supabase.sql` (versión 4) y presiona **Run**.
   Si ya lo habías corrido, no hace falta repetirlo (y si lo repites no borra datos).

## 2. Subir a GitHub

1. Crea un repositorio nuevo en GitHub (puede ser privado).
2. **Add file → Upload files**, arrastra **el contenido** de esta carpeta (no la carpeta misma) y confirma con **Commit changes**.
3. Para actualizar más adelante: sube los archivos nuevos al mismo repositorio; GitHub reemplaza los que se llaman igual.

## 3. Publicar en Vercel

1. En vercel.com entra con GitHub → **Add New → Project** → elige el repositorio.
2. Vercel detecta **Vite** solo. Presiona **Deploy**.
3. No hacen falta variables de entorno: la app usa la URL y la clave pública (publishable) de Supabase.

**Nunca** pongas la clave `service_role` o secret de Supabase en este proyecto.

## 4. Ingreso con correo institucional (opcional)

Solo si vas a usar «correo institucional» en una sala:

1. Supabase → **Authentication → Sign In / Providers → Email**: déjalo activado.
2. **Authentication → Emails → Magic Link**: el texto del correo debe incluir `{{ .Token }}` (el código de 6 dígitos), por ejemplo: `Su código para votar es {{ .Token }}`.
3. **Authentication → URL Configuration → Site URL**: pon la dirección de Vercel.
4. El correo gratuito de Supabase envía pocos mensajes por hora. Para una sala grande, configura un SMTP propio (Authentication → Emails → SMTP).

## Probar en tu computadora

```
npm install
npm run dev
```

## Qué trae

**Durante la sesión**
- Uso de la palabra con cola, turnos con cronómetro y aviso en el tablero.
- Asistencia automática al entrar con PIN; el miembro puede registrar su salida.
- Un teléfono por curul (la Presidencia puede desconectar un teléfono).
- Recesos con cuenta regresiva; no se puede votar durante un receso.
- Mensajes a los celulares (normales o urgentes) y, si se quiere, también al público.
- Votación de prueba para revisar los teléfonos, sin efecto oficial.

**Votaciones**
- Voto secreto: solo se sabe quién votó; el voto no se cambia y la Mesa no puede votar por nadie.
- Texto completo y enlace al documento, que los miembros leen en el celular.
- Enmiendas ligadas a su proyecto: se votan antes que el proyecto.
- Votación en bloque: varias iniciativas en una sola votación, con el mismo resultado para todas.

**Público, Secretaría y acta**
- Página pública y pantalla de sala (`?mode=public&p=CÓDIGO`), con solo totales o voto nominal.
- Clave de Secretaría: asistencia, auditoría y acta, sin poder abrir ni cerrar votaciones.
- Auditoría encadenada: avisa si alguien altera el registro.
- Terminar sesión y emitir el acta oficial en PDF (botón «Imprimir o guardar como PDF») con QR y código de verificación.
- Verificación pública de actas (`?mode=verify`) y archivo público de sesiones (`?mode=archive`).

**Institución** (menú «Institución» en la computadora, o `?mode=org`)
- Padrón permanente con correos, que se carga en cada sala nueva con PIN nuevos.
- Plantillas del orden del día.
- Tarjetas imprimibles: 8 por hoja, con QR de la curul (sin el PIN) y el PIN escrito.
- Archivo y estadísticas de asistencia, participación y cohesión por bancada.
- Ingreso con correo institucional: el miembro recibe un código y entra sin PIN.

## Dónde está cada cosa

- **Presidencia → Orden del Día:** voto secreto, texto completo, enmiendas y votación en bloque.
- **Presidencia → Asistencia y teléfonos:** terminar sesión y emitir el acta, forma de ingreso y correos, tarjetas, página pública, clave de Secretaría y auditoría.
- **Institución:** padrón, plantillas, archivo y estadísticas.
