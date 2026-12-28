import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { Script } from 'node:vm'

const read = name => readFileSync(name, 'utf8')
const modules = [
  'core',
  'demo',
  'lineage',
  'layout',
  'diff',
  'exports',
  'share',
  'local',
  'view',
  'portable-chart',
  'canvas',
  'inspector',
  'shell',
  'studio',
]

const body = modules
  .map(mod =>
    stripTypeScriptTypes(read('src/' + mod + '.ts'))
      .replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
      .replace(/^import\s+['"][^'"]+['"];?\s*$/gm, '')
      .replace(/^export\s+/gm, ''),
  )
  .join('\n')

const script =
  '(function(){ "use strict";\n' +
  body +
  '\ndocument.getElementById("root").innerHTML=shell(true); mountStudio(document.querySelector(".app"),executeLocal,drawPortable,true);\n})()'

new Script(script)
const css = read('src/style.css').replace(/^@tailwind .*$/gm, '')
const html = read('index.html')
  .replace('</head>', '<style>' + css + '</style></head>')
  .replace('<script type="module" src="/src/main.tsx"></script>', () => '<script>' + script.replace(/<\/script/gi, '<\\/script') + '</script>')

mkdirSync('portable', { recursive: true })
writeFileSync('portable/FlowSQL-Preview.html', html)
console.log('Portable browser edition:', html.length, 'characters')
