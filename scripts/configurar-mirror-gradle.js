// No CI, o Gradle baixa as dependências Android do zero a cada rodada e o
// Maven Central limita o IP compartilhado dos runners (403/429), derrubando
// a geração do APK de forma intermitente. Este script instala um init
// script do Gradle que consulta primeiro o mirror do Google do Maven
// Central; o Maven Central continua na lista como reserva para o que o
// mirror ainda não tiver. Fora do CI não faz nada.
const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.CI) {
  process.exit(0);
}

const initScript = `
// EriMax: mirror do Maven Central primeiro no CI (evita 403/429 do
// Maven Central no IP compartilhado do runner). O Maven Central declarado
// pelo projeto continua depois, como reserva.
def erimaxMirrorUrl = 'https://maven-central.storage-download.googleapis.com/maven2/'
def erimaxAddMirrorFirst = { repositories ->
    if (repositories.findByName('erimaxMavenCentralMirror') == null) {
        def mirror = repositories.maven {
            name = 'erimaxMavenCentralMirror'
            url = erimaxMirrorUrl
        }
        repositories.remove(mirror)
        repositories.add(0, mirror)
    }
}
beforeSettings { settings ->
    erimaxAddMirrorFirst(settings.pluginManagement.repositories)
    erimaxAddMirrorFirst(settings.dependencyResolutionManagement.repositories)
    erimaxAddMirrorFirst(settings.buildscript.repositories)
}
allprojects { project ->
    erimaxAddMirrorFirst(project.buildscript.repositories)
    erimaxAddMirrorFirst(project.repositories)
}
`;

const gradleHome = process.env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle');
const initDir = path.join(gradleHome, 'init.d');
fs.mkdirSync(initDir, { recursive: true });
fs.writeFileSync(path.join(initDir, 'erimax-maven-central-mirror.gradle'), initScript);
console.log('[EriMax] Mirror do Maven Central configurado para o Gradle no CI.');
