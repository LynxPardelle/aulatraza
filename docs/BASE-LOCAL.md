# Operación de AulaTraza

## Demo local

Usa Node 24 y ejecuta `npm --prefix services ci` y `npm --prefix web ci`. En terminales distintas ejecuta `npm run dev:demo` y `npm run dev:web`. Abre http://localhost:4200 y entra con **Abrir demo local**. La organización `demo` tiene un coordinador ficticio y comienza vacía. El proxy conecta con el proceso de loopback en el puerto 4201.

1. Registra un curso con una vigencia corta y un grupo. Inscribe una persona ficticia.
2. En el grupo, adjunta un PDF ficticio y registra la realización. Consulta la evidencia pendiente y su versión.
3. Abre el documento, registra una decisión y un motivo, y consulta el reporte en el día límite y el día posterior.
4. Descarga el CSV. Al corregir el archivo, consulta el historial para recuperar la versión anterior.

La demo mantiene los archivos y registros en memoria hasta reiniciar el proceso. La API local en modo normal (`npm run dev:api`) sólo ofrece salud. Los handlers Lambda usan el autorizador JWT y los servicios AWS del ambiente.

## Identidades en la nube

Las altas del pool son administradas. Una vez creada la cuenta en el pool del ambiente, un operador IAM puede conceder la membresía desde la raíz:

```sh
python tools/membership.py testing organizacion-demo usuario-ficticio@example.invalid coordinator
```

El operador usa la identidad y región AWS seleccionadas. El comando consulta el pool y la tabla del stack correspondiente, comprueba que la cuenta esté habilitada y vincula su `sub` a la organización. Admite `coordinator`, `instructor` y `reviewer`. Repetir la misma alta conserva el rol y otros atributos. Una membresía revocada o con otro rol requiere una operación administrativa distinta. El coordinador asigna los identificadores de instructores y revisores al crear el grupo.

## Ensayo de recuperación en testing

Una vez desplegado el stack `aulatraza-testing` con PITR y versionado, `python -B tools/recover-testing.py` crea un registro y dos versiones de un archivo sintético. Espera el horizonte recuperable de DynamoDB, cambia la referencia del registro, restaura la tabla a otro nombre y compara el registro restaurado y el SHA-256 de los bytes originales. La tabla de restauración es una copia del ambiente y genera costes mientras exista. El script limita su lectura al fixture y solicita la eliminación de la copia temporal y de sus propios datos al terminar. Si se interrumpe, el identificador impreso permite localizar la copia `aulatraza-testing-restore-<id>`, la clave `DRILL#<id>` y las versiones de `staging/recovery-drill/<id>.txt`.

Antes de introducir documentos reales, el responsable de la organización debe acordar el plazo de conservación, quién puede acceder a versiones anteriores y cómo se tramita una eliminación. El ensayo técnico y esa decisión se registran por separado en el plan.
