import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { access, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AULATRAZA_PLAYWRIGHT || 'playwright-core');
const executablePath = process.env.AULATRAZA_CHROME || chromium.executablePath();
await access(executablePath);
if (process.argv.includes('--check')) process.exit(0);

let phase = 'arranque del navegador';
let latestHttp = '';
let browser;
const note = value => { phase = value; console.log(value); };
try {
  let body = '';
  for await (const chunk of process.stdin) body += chunk;
  const config = JSON.parse(body);
  browser = await chromium.launch({ executablePath, headless: true });
  const actor = config.actors[0];
  const first = await login(actor);
  await openOrg(first.page, actor.org);
  await first.page.getByText('No hay cursos registrados en esta organización.', {exact:true}).waitFor();
  note('Catálogo autorizado, organización de QA vacía.');
  if (config.stage === 'testing') {
    await verifyIsolation();
    await verifyTraining(first.page);
  }
  await first.page.getByRole('button', {name:'Cerrar sesión', exact:true}).click();
  await first.page.getByRole('button', {name:'Acceder a mi organización',exact:true}).waitFor();
  note('Cierre de sesión verificado.');

  async function login(identity) {
    const context = await browser.newContext({locale:'es-MX',acceptDownloads:true});
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    context.on('response', response => {
      const url = new URL(response.url());
      if (response.status() >= 400 && (url.origin === config.origin || url.origin === config.cognito ||
          url.hostname.endsWith('.amazonaws.com'))) {
        latestHttp = response.request().method() + ' ' + url.hostname + ' HTTP ' + response.status();
      }
    });
    note('Acceso mediante Cognito y PKCE.');
    const cfg = await context.request.get(config.origin + '/runtime-config.json');
    assert.equal(cfg.status(), 200);
    const settings = await cfg.json();
    assert.equal(settings.cognitoDomain, config.cognito);
    await page.goto(config.origin);
    const authorization = page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.origin === config.cognito && url.pathname === '/oauth2/authorize' &&
        url.searchParams.get('code_challenge_method') === 'S256' && !!url.searchParams.get('code_challenge') &&
        url.searchParams.get('redirect_uri') === config.origin + '/' && url.searchParams.get('response_type') === 'code';
    });
    await page.getByRole('button',{name:'Acceder a mi organización'}).click();
    await authorization;
    const email = page.locator('input[name=username]:visible,input[type=email]:visible').first();
    await email.waitFor();
    assert.equal(new URL(page.url()).origin, config.cognito);
    await email.fill(identity.username);
    const pass = page.locator('input[type=password]:visible').first();
    if (!await pass.isVisible()) await page.locator('button[type=submit]:visible,input[type=submit]:visible').first().click();
    await pass.waitFor();
    assert.equal(new URL(page.url()).origin, config.cognito);
    await pass.fill(identity.password);
    const token = page.waitForResponse(response => response.url() === config.cognito + '/oauth2/token');
    await pass.press('Enter');
    assert.equal((await token).status(),200);
    await page.getByLabel('Identificador de organización',{exact:true}).waitFor();
    assert.equal(new URL(page.url()).origin, config.origin);
    return {context, page};
  }

  async function openOrg(page, org) {
    await page.getByLabel('Identificador de organización',{exact:true}).fill(org);
    await page.getByRole('button',{name:'Abrir organización',exact:true}).click();
  }

  async function verifyIsolation() {
    const other = await login(config.actors[1]);
    await openOrg(other.page, config.actors[1].org);
    await other.page.getByText('No hay cursos registrados en esta organización.',{exact:true}).waitFor();
    note('Aislamiento de las dos organizaciones sintéticas.');
    const denial = other.page.waitForResponse(r => r.url().endsWith('/' + actor.org + '/courses'));
    await openOrg(other.page, actor.org);
    assert.equal((await denial).status(),403);
    await other.page.getByRole('alert').filter({hasText:'permiso'}).waitFor();
    await other.context.close();
    latestHttp = '';
  }

  async function verifyTraining(page) {
    const button = name => page.getByRole('button', {name,exact:true});
    const label = name => page.getByLabel(name,{exact:true});
    const seen = name => page.getByText(name,{exact:true}).waitFor();
    const summary = name => page.locator('summary').filter({hasText:name}).click();
    note('Alta de curso y grupo, inscripción del participante ficticio.');
    await summary('Registrar un curso');
    await label('Identificador').fill('curso');
    await label('Nombre del curso').fill('Curso ficticio');
    await page.getByLabel('Vigencia en días').fill('90');
    await button('Guardar revisión').click();
    await seen('Revisión de curso guardada.');
    await button('Grupos').click();
    await summary('Crear grupo');
    await label('Identificador').fill('equipo');
    await label('Nombre del grupo').fill('Grupo ficticio');
    await button('Crear grupo').click();
    await seen('Grupo creado.');
    await button('Abrir grupo').click();
    await summary('Inscribir participante');
    await label('Identificador interno').fill('persona');
    await label('Nombre').fill('Persona ficticia');
    await button('Inscribir').click();
    await seen('Participante inscrito.');
    await button('Ver evidencias').click();
    await summary('Registrar realización y PDF');
    await page.locator('select[name=person]').selectOption('persona');
    await page.locator('select[name=course]').selectOption('curso/1');
    const today = new Date().toISOString().slice(0,10);
    await label('Fecha de realización').fill(today);
    note('Carga directa a S3 y confirmación versionada.');
    const pdf = syntheticPdf();
    await page.locator('input[type=file]').setInputFiles({name:'prueba.pdf',mimeType:'application/pdf',buffer:pdf});
    await button('Confirmar evidencia').click();
    await seen('Evidencia registrada y pendiente de revisión.');
    note('Aprobación, histórico y descarga de la versión original.');
    await button('Ver').click();
    await label('Motivo').fill('Verificación de beta sintética');
    await page.getByRole('combobox',{name:/Decisión/}).selectOption('accepted');
    await button('Registrar decisión').click();
    await seen('Decisión registrada sobre la versión revisada.');
    await button('Ver').click();
    await button('Ver historial de decisiones').click();
    await seen('Revisión 1 · Pendiente');
    await seen('Revisión 2 · Aceptada');
    const evidenceDownload = page.waitForEvent('download',{predicate:d=>d.suggestedFilename().endsWith('.pdf')});
    await button('Abrir PDF de revisión 1').click();
    const downloaded = await readFile(await (await evidenceDownload).path());
    const sha = bytes => createHash('sha256').update(bytes).digest('hex');
    assert.equal(sha(downloaded),sha(pdf));
    note('Exportación CSV y verificación de campos y revisión.');
    const reportDownload = page.waitForEvent('download',{predicate:d=>d.suggestedFilename().endsWith('.csv')});
    await button('Exportar CSV').click();
    const csv = await readFile(await (await reportDownload).path(),'utf8');
    for (const value of ['Persona ficticia','Curso ficticio','accepted','evidenceVersion','"2"']) assert.ok(csv.includes(value));
  }
} catch (error) {
  // A raw automation exception can include a signed URL, OAuth code or form contents.
  console.error('Fallo en ' + phase + ' (' + error.name + ')' + (latestHttp ? ' · ' + latestHttp : ''));
  process.exitCode = 1;
} finally {
  await browser?.close();
}

function syntheticPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> >>',
  ];
  let text = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(text));
    text += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const start = Buffer.byteLength(text);
  text += 'xref\n0 4\n0000000000 65535 f \n';
  for (const offset of offsets.slice(1)) text += String(offset).padStart(10,'0') + ' 00000 n \n';
  text += 'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(text);
}
