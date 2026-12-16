import { LanguageDescription, LanguageSupport, StreamLanguage } from '@codemirror/language';

/**
 * 代码块语言注册表（120+ 种语言/方言）：
 * - 常用语言优先使用 CodeMirror 6 原生 Lezer 语言包；
 * - 其余语言全部按需动态 import `@codemirror/legacy-modes/mode/*`，
 *   不写对应语言代码块时不会加载该 chunk，零首屏体积成本。
 */
const legacy = (parser) => new LanguageSupport(StreamLanguage.define(parser));

/**
 * 统一语言目录（同时驱动 CodeMirror 语法高亮与代码块语言菜单）：
 * - value：写进 ``` 围栏的标准标识
 * - label：菜单展示名
 * - alias：可被围栏匹配或搜索命中的别名列表
 * - popular：是否置顶在常用分组
 */
const REGISTRY = [
  // ---- 常用 25 种（默认置顶）----
  { value: 'javascript', label: 'JavaScript', alias: ['js', 'ecmascript', 'node', 'mjs', 'cjs'], popular: true, load: () => import('@codemirror/lang-javascript').then((m) => m.javascript()) },
  { value: 'typescript', label: 'TypeScript', alias: ['ts', 'mts', 'cts'], popular: true, load: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true })) },
  { value: 'python', label: 'Python', alias: ['py', 'py3'], popular: true, load: () => import('@codemirror/lang-python').then((m) => m.python()) },
  { value: 'java', label: 'Java', alias: [], popular: true, load: () => import('@codemirror/lang-java').then((m) => m.java()) },
  { value: 'c', label: 'C', alias: ['h'], popular: true, load: () => import('@codemirror/lang-cpp').then((m) => m.cpp()) },
  { value: 'cpp', label: 'C++', alias: ['c++', 'cc', 'cxx', 'hpp'], popular: true, load: () => import('@codemirror/lang-cpp').then((m) => m.cpp()) },
  { value: 'csharp', label: 'C#', alias: ['c#', 'cs', 'dotnet'], popular: true, load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.csharp)) },
  { value: 'go', label: 'Go', alias: ['golang'], popular: true, load: () => import('@codemirror/lang-go').then((m) => m.go()) },
  { value: 'rust', label: 'Rust', alias: ['rs'], popular: true, load: () => import('@codemirror/lang-rust').then((m) => m.rust()) },
  { value: 'php', label: 'PHP', alias: [], popular: true, load: () => import('@codemirror/lang-php').then((m) => m.php()) },
  { value: 'ruby', label: 'Ruby', alias: ['rb'], popular: true, load: () => import('@codemirror/legacy-modes/mode/ruby').then((m) => legacy(m.ruby)) },
  { value: 'swift', label: 'Swift', alias: [], popular: true, load: () => import('@codemirror/legacy-modes/mode/swift').then((m) => legacy(m.swift)) },
  { value: 'kotlin', label: 'Kotlin', alias: ['kt', 'kts'], popular: true, load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.kotlin)) },
  { value: 'sql', label: 'SQL', alias: ['standardsql'], popular: true, load: () => import('@codemirror/lang-sql').then((m) => m.sql({ dialect: m.StandardSQL })) },
  { value: 'bash', label: 'Shell', alias: ['sh', 'shell', 'zsh', 'shellscript'], popular: true, load: () => import('@codemirror/legacy-modes/mode/shell').then((m) => legacy(m.shell)) },
  { value: 'powershell', label: 'PowerShell', alias: ['ps1', 'pwsh', 'ps'], popular: true, load: () => import('@codemirror/legacy-modes/mode/powershell').then((m) => legacy(m.powerShell)) },
  { value: 'html', label: 'HTML', alias: ['htm', 'xhtml'], popular: true, load: () => import('@codemirror/lang-html').then((m) => m.html()) },
  { value: 'css', label: 'CSS', alias: [], popular: true, load: () => import('@codemirror/lang-css').then((m) => m.css()) },
  { value: 'scss', label: 'SCSS', alias: [], popular: true, load: () => import('@codemirror/lang-sass').then((m) => m.sass()) },
  { value: 'json', label: 'JSON', alias: ['json5', 'jsonc'], popular: true, load: () => import('@codemirror/lang-json').then((m) => m.json()) },
  { value: 'yaml', label: 'YAML', alias: ['yml'], popular: true, load: () => import('@codemirror/lang-yaml').then((m) => m.yaml()) },
  { value: 'xml', label: 'XML', alias: ['svg', 'xsl', 'plist'], popular: true, load: () => import('@codemirror/lang-xml').then((m) => m.xml()) },
  { value: 'markdown', label: 'Markdown', alias: ['md', 'mkd'], popular: true, load: () => import('@codemirror/lang-markdown').then((m) => m.markdown()) },
  { value: 'diff', label: 'Diff', alias: ['patch'], popular: true, load: () => import('@codemirror/legacy-modes/mode/diff').then((m) => legacy(m.diff)) },
  { value: 'dockerfile', label: 'Dockerfile', alias: ['docker'], popular: true, load: () => import('@codemirror/legacy-modes/mode/dockerfile').then((m) => legacy(m.dockerFile)) },

  // ---- 扩展语言（按字母序排列，覆盖 Typora / CodeMirror 全系语言）----
  { value: 'apl', label: 'APL', alias: [], load: () => import('@codemirror/legacy-modes/mode/apl').then((m) => legacy(m.apl)) },
  { value: 'asciiarmor', label: 'ASCII Armor', alias: ['pgp'], load: () => import('@codemirror/legacy-modes/mode/asciiarmor').then((m) => legacy(m.asciiArmor)) },
  { value: 'asn1', label: 'ASN.1', alias: [], load: () => import('@codemirror/legacy-modes/mode/asn1').then((m) => legacy(m.asn1({}))) },
  { value: 'asterisk', label: 'Asterisk', alias: [], load: () => import('@codemirror/legacy-modes/mode/asterisk').then((m) => legacy(m.asterisk)) },
  { value: 'brainfuck', label: 'Brainfuck', alias: ['bf'], load: () => import('@codemirror/legacy-modes/mode/brainfuck').then((m) => legacy(m.brainfuck)) },
  { value: 'cql', label: 'CQL (Cassandra)', alias: ['cassandra'], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.cassandra)) },
  { value: 'ceylon', label: 'Ceylon', alias: [], load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.ceylon)) },
  { value: 'clojure', label: 'Clojure', alias: ['clj', 'cljs'], load: () => import('@codemirror/legacy-modes/mode/clojure').then((m) => legacy(m.clojure)) },
  { value: 'cmake', label: 'CMake', alias: [], load: () => import('@codemirror/legacy-modes/mode/cmake').then((m) => legacy(m.cmake)) },
  { value: 'cobol', label: 'COBOL', alias: ['cbl'], load: () => import('@codemirror/legacy-modes/mode/cobol').then((m) => legacy(m.cobol)) },
  { value: 'coffeescript', label: 'CoffeeScript', alias: ['coffee'], load: () => import('@codemirror/legacy-modes/mode/coffeescript').then((m) => legacy(m.coffeeScript)) },
  { value: 'commonlisp', label: 'Common Lisp', alias: ['lisp', 'cl'], load: () => import('@codemirror/legacy-modes/mode/commonlisp').then((m) => legacy(m.commonLisp)) },
  { value: 'crystal', label: 'Crystal', alias: ['cr'], load: () => import('@codemirror/legacy-modes/mode/crystal').then((m) => legacy(m.crystal)) },
  { value: 'cypher', label: 'Cypher', alias: ['neo4j'], load: () => import('@codemirror/legacy-modes/mode/cypher').then((m) => legacy(m.cypher)) },
  { value: 'cython', label: 'Cython', alias: ['pyx'], load: () => import('@codemirror/legacy-modes/mode/python').then((m) => legacy(m.cython)) },
  { value: 'd', label: 'D', alias: ['dlang'], load: () => import('@codemirror/legacy-modes/mode/d').then((m) => legacy(m.d)) },
  { value: 'dart', label: 'Dart', alias: [], load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.dart)) },
  { value: 'dtd', label: 'DTD', alias: [], load: () => import('@codemirror/legacy-modes/mode/dtd').then((m) => legacy(m.dtd)) },
  { value: 'dylan', label: 'Dylan', alias: [], load: () => import('@codemirror/legacy-modes/mode/dylan').then((m) => legacy(m.dylan)) },
  { value: 'ebnf', label: 'EBNF', alias: ['bnf'], load: () => import('@codemirror/legacy-modes/mode/ebnf').then((m) => legacy(m.ebnf)) },
  { value: 'ecl', label: 'ECL', alias: [], load: () => import('@codemirror/legacy-modes/mode/ecl').then((m) => legacy(m.ecl)) },
  { value: 'eiffel', label: 'Eiffel', alias: [], load: () => import('@codemirror/legacy-modes/mode/eiffel').then((m) => legacy(m.eiffel)) },
  { value: 'elm', label: 'Elm', alias: [], load: () => import('@codemirror/legacy-modes/mode/elm').then((m) => legacy(m.elm)) },
  { value: 'erlang', label: 'Erlang', alias: ['erl'], load: () => import('@codemirror/legacy-modes/mode/erlang').then((m) => legacy(m.erlang)) },
  { value: 'esper', label: 'Esper', alias: [], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.esper)) },
  { value: 'factor', label: 'Factor', alias: [], load: () => import('@codemirror/legacy-modes/mode/factor').then((m) => legacy(m.factor)) },
  { value: 'fcl', label: 'FCL', alias: [], load: () => import('@codemirror/legacy-modes/mode/fcl').then((m) => legacy(m.fcl)) },
  { value: 'forth', label: 'Forth', alias: ['fth'], load: () => import('@codemirror/legacy-modes/mode/forth').then((m) => legacy(m.forth)) },
  { value: 'fortran', label: 'Fortran', alias: ['f90', 'f95'], load: () => import('@codemirror/legacy-modes/mode/fortran').then((m) => legacy(m.fortran)) },
  { value: 'fsharp', label: 'F#', alias: ['f#', 'fs'], load: () => import('@codemirror/legacy-modes/mode/mllike').then((m) => legacy(m.fSharp)) },
  { value: 'gas', label: 'Assembly (GAS)', alias: ['asm', 's', 'assembly'], load: () => import('@codemirror/legacy-modes/mode/gas').then((m) => legacy(m.gas)) },
  { value: 'arm', label: 'Assembly (ARM)', alias: ['gasarm', 'armasm'], load: () => import('@codemirror/legacy-modes/mode/gas').then((m) => legacy(m.gasArm)) },
  { value: 'gherkin', label: 'Gherkin', alias: ['cucumber', 'feature'], load: () => import('@codemirror/legacy-modes/mode/gherkin').then((m) => legacy(m.gherkin)) },
  { value: 'glsl', label: 'GLSL (Shader)', alias: ['shader', 'frag', 'vert'], load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.shader)) },
  { value: 'gpsql', label: 'Greenplum SQL', alias: [], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.gpSQL)) },
  { value: 'gql', label: 'Google SQL', alias: [], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.gql)) },
  { value: 'groovy', label: 'Groovy', alias: ['gradle'], load: () => import('@codemirror/legacy-modes/mode/groovy').then((m) => legacy(m.groovy)) },
  { value: 'gss', label: 'GSS', alias: [], load: () => import('@codemirror/legacy-modes/mode/css').then((m) => legacy(m.gss)) },
  { value: 'haskell', label: 'Haskell', alias: ['hs'], load: () => import('@codemirror/legacy-modes/mode/haskell').then((m) => legacy(m.haskell)) },
  { value: 'haxe', label: 'Haxe', alias: ['hx'], load: () => import('@codemirror/legacy-modes/mode/haxe').then((m) => legacy(m.haxe)) },
  { value: 'hive', label: 'Hive SQL', alias: ['hql'], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.hive)) },
  { value: 'http', label: 'HTTP', alias: [], load: () => import('@codemirror/legacy-modes/mode/http').then((m) => legacy(m.http)) },
  { value: 'hxml', label: 'HXML', alias: [], load: () => import('@codemirror/legacy-modes/mode/haxe').then((m) => legacy(m.hxml)) },
  { value: 'idl', label: 'IDL', alias: [], load: () => import('@codemirror/legacy-modes/mode/idl').then((m) => legacy(m.idl)) },
  { value: 'ini', label: 'INI / Properties', alias: ['properties', 'cfg', 'conf', 'env', 'dotenv'], load: () => import('@codemirror/legacy-modes/mode/properties').then((m) => legacy(m.properties)) },
  { value: 'jinja2', label: 'Jinja2', alias: ['jinja', 'j2'], load: () => import('@codemirror/legacy-modes/mode/jinja2').then((m) => legacy(m.jinja2)) },
  { value: 'jsonld', label: 'JSON-LD', alias: [], load: () => import('@codemirror/legacy-modes/mode/javascript').then((m) => legacy(m.jsonld)) },
  { value: 'jsx', label: 'JSX', alias: ['react'], load: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true })) },
  { value: 'julia', label: 'Julia', alias: ['jl'], load: () => import('@codemirror/legacy-modes/mode/julia').then((m) => legacy(m.julia)) },
  { value: 'latex', label: 'LaTeX / TeX', alias: ['tex', 'stex'], load: () => import('@codemirror/legacy-modes/mode/stex').then((m) => legacy(m.stex)) },
  { value: 'less', label: 'Less', alias: [], load: () => import('@codemirror/legacy-modes/mode/css').then((m) => legacy(m.less)) },
  { value: 'livescript', label: 'LiveScript', alias: ['ls'], load: () => import('@codemirror/legacy-modes/mode/livescript').then((m) => legacy(m.liveScript)) },
  { value: 'lua', label: 'Lua', alias: [], load: () => import('@codemirror/legacy-modes/mode/lua').then((m) => legacy(m.lua)) },
  { value: 'mariadb', label: 'MariaDB SQL', alias: [], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.mariaDB)) },
  { value: 'mathematica', label: 'Mathematica', alias: ['wl', 'wolfram'], load: () => import('@codemirror/legacy-modes/mode/mathematica').then((m) => legacy(m.mathematica)) },
  { value: 'matlab', label: 'MATLAB / Octave', alias: ['octave'], load: () => import('@codemirror/legacy-modes/mode/octave').then((m) => legacy(m.octave)) },
  { value: 'mbox', label: 'Mbox', alias: [], load: () => import('@codemirror/legacy-modes/mode/mbox').then((m) => legacy(m.mbox)) },
  { value: 'mermaid', label: 'Mermaid 图表', alias: ['mmd'], load: () => import('@codemirror/lang-markdown').then((m) => m.markdown()) },
  { value: 'mirc', label: 'mIRC', alias: [], load: () => import('@codemirror/legacy-modes/mode/mirc').then((m) => legacy(m.mirc)) },
  { value: 'modelica', label: 'Modelica', alias: [], load: () => import('@codemirror/legacy-modes/mode/modelica').then((m) => legacy(m.modelica)) },
  { value: 'mscgen', label: 'MscGen', alias: [], load: () => import('@codemirror/legacy-modes/mode/mscgen').then((m) => legacy(m.mscgen)) },
  { value: 'mssql', label: 'MS SQL', alias: ['tsql'], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.msSQL)) },
  { value: 'mumps', label: 'MUMPS', alias: [], load: () => import('@codemirror/legacy-modes/mode/mumps').then((m) => legacy(m.mumps)) },
  { value: 'mysql', label: 'MySQL', alias: [], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.mySQL)) },
  { value: 'nesc', label: 'nesC', alias: [], load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.nesC)) },
  { value: 'nginx', label: 'Nginx', alias: [], load: () => import('@codemirror/legacy-modes/mode/nginx').then((m) => legacy(m.nginx)) },
  { value: 'nsis', label: 'NSIS', alias: ['nsi'], load: () => import('@codemirror/legacy-modes/mode/nsis').then((m) => legacy(m.nsis)) },
  { value: 'ntriples', label: 'N-Triples', alias: ['nt'], load: () => import('@codemirror/legacy-modes/mode/ntriples').then((m) => legacy(m.ntriples)) },
  { value: 'objectivec', label: 'Objective-C', alias: ['objc', 'obj-c', 'mm'], load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.objectiveC)) },
  { value: 'objectivecpp', label: 'Objective-C++', alias: ['objcpp', 'obj-c++'], load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.objectiveCpp)) },
  { value: 'ocaml', label: 'OCaml', alias: ['ml'], load: () => import('@codemirror/legacy-modes/mode/mllike').then((m) => legacy(m.oCaml)) },
  { value: 'oz', label: 'Oz', alias: [], load: () => import('@codemirror/legacy-modes/mode/oz').then((m) => legacy(m.oz)) },
  { value: 'pascal', label: 'Pascal', alias: ['delphi', 'pas'], load: () => import('@codemirror/legacy-modes/mode/pascal').then((m) => legacy(m.pascal)) },
  { value: 'pegjs', label: 'PEG.js', alias: [], load: () => import('@codemirror/legacy-modes/mode/pegjs').then((m) => legacy(m.pegjs)) },
  { value: 'perl', label: 'Perl', alias: ['pl'], load: () => import('@codemirror/legacy-modes/mode/perl').then((m) => legacy(m.perl)) },
  { value: 'pgsql', label: 'PostgreSQL', alias: ['postgres', 'postgresql'], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.pgSQL)) },
  { value: 'pig', label: 'Pig Latin', alias: [], load: () => import('@codemirror/legacy-modes/mode/pig').then((m) => legacy(m.pig)) },
  { value: 'plsql', label: 'PL/SQL', alias: ['oracle'], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.plSQL)) },
  { value: 'protobuf', label: 'Protocol Buffers', alias: ['proto'], load: () => import('@codemirror/legacy-modes/mode/protobuf').then((m) => legacy(m.protobuf)) },
  { value: 'pug', label: 'Pug', alias: ['jade'], load: () => import('@codemirror/legacy-modes/mode/pug').then((m) => legacy(m.pug)) },
  { value: 'puppet', label: 'Puppet', alias: ['pp'], load: () => import('@codemirror/legacy-modes/mode/puppet').then((m) => legacy(m.puppet)) },
  { value: 'q', label: 'Q', alias: ['kdb'], load: () => import('@codemirror/legacy-modes/mode/q').then((m) => legacy(m.q)) },
  { value: 'r', label: 'R', alias: ['rlang'], load: () => import('@codemirror/legacy-modes/mode/r').then((m) => legacy(m.r)) },
  { value: 'rpm-spec', label: 'RPM Spec', alias: ['spec'], load: () => import('@codemirror/legacy-modes/mode/rpm').then((m) => legacy(m.rpmSpec)) },
  { value: 'sas', label: 'SAS', alias: [], load: () => import('@codemirror/legacy-modes/mode/sas').then((m) => legacy(m.sas)) },
  { value: 'sass', label: 'Sass', alias: [], load: () => import('@codemirror/legacy-modes/mode/sass').then((m) => legacy(m.sass)) },
  { value: 'scala', label: 'Scala', alias: [], load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.scala)) },
  { value: 'scheme', label: 'Scheme', alias: ['scm', 'rkt', 'racket'], load: () => import('@codemirror/legacy-modes/mode/scheme').then((m) => legacy(m.scheme)) },
  { value: 'sieve', label: 'Sieve', alias: [], load: () => import('@codemirror/legacy-modes/mode/sieve').then((m) => legacy(m.sieve)) },
  { value: 'smalltalk', label: 'Smalltalk', alias: ['st'], load: () => import('@codemirror/legacy-modes/mode/smalltalk').then((m) => legacy(m.smalltalk)) },
  { value: 'sml', label: 'Standard ML', alias: [], load: () => import('@codemirror/legacy-modes/mode/mllike').then((m) => legacy(m.sml)) },
  { value: 'solr', label: 'Solr', alias: [], load: () => import('@codemirror/legacy-modes/mode/solr').then((m) => legacy(m.solr)) },
  { value: 'sparksql', label: 'Spark SQL', alias: [], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.sparkSQL)) },
  { value: 'sparql', label: 'SPARQL', alias: ['rq'], load: () => import('@codemirror/legacy-modes/mode/sparql').then((m) => legacy(m.sparql)) },
  { value: 'spreadsheet', label: 'Spreadsheet', alias: ['excel'], load: () => import('@codemirror/legacy-modes/mode/spreadsheet').then((m) => legacy(m.spreadsheet)) },
  { value: 'sqlite', label: 'SQLite', alias: [], load: () => import('@codemirror/legacy-modes/mode/sql').then((m) => legacy(m.sqlite)) },
  { value: 'squirrel', label: 'Squirrel', alias: ['nut'], load: () => import('@codemirror/legacy-modes/mode/clike').then((m) => legacy(m.squirrel)) },
  { value: 'stylus', label: 'Stylus', alias: ['styl'], load: () => import('@codemirror/legacy-modes/mode/stylus').then((m) => legacy(m.stylus)) },
  { value: 'tcl', label: 'Tcl', alias: [], load: () => import('@codemirror/legacy-modes/mode/tcl').then((m) => legacy(m.tcl)) },
  { value: 'textile', label: 'Textile', alias: [], load: () => import('@codemirror/legacy-modes/mode/textile').then((m) => legacy(m.textile)) },
  { value: 'tiddlywiki', label: 'TiddlyWiki', alias: [], load: () => import('@codemirror/legacy-modes/mode/tiddlywiki').then((m) => legacy(m.tiddlyWiki)) },
  { value: 'tiki', label: 'Tiki Wiki', alias: [], load: () => import('@codemirror/legacy-modes/mode/tiki').then((m) => legacy(m.tiki)) },
  { value: 'toml', label: 'TOML', alias: [], load: () => import('@codemirror/legacy-modes/mode/toml').then((m) => legacy(m.toml)) },
  { value: 'troff', label: 'troff / man', alias: ['man', 'roff'], load: () => import('@codemirror/legacy-modes/mode/troff').then((m) => legacy(m.troff)) },
  { value: 'tsx', label: 'TSX', alias: [], load: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true, typescript: true })) },
  { value: 'ttcn', label: 'TTCN-3', alias: [], load: () => import('@codemirror/legacy-modes/mode/ttcn').then((m) => legacy(m.ttcn)) },
  { value: 'ttcn-cfg', label: 'TTCN-CFG', alias: [], load: () => import('@codemirror/legacy-modes/mode/ttcn-cfg').then((m) => legacy(m.ttcnCfg)) },
  { value: 'turtle', label: 'Turtle (RDF)', alias: ['ttl'], load: () => import('@codemirror/legacy-modes/mode/turtle').then((m) => legacy(m.turtle)) },
  { value: 'vb', label: 'Visual Basic', alias: ['vbnet', 'vba'], load: () => import('@codemirror/legacy-modes/mode/vb').then((m) => legacy(m.vb)) },
  { value: 'vbscript', label: 'VBScript', alias: ['vbs'], load: () => import('@codemirror/legacy-modes/mode/vbscript').then((m) => legacy(m.vbScript)) },
  { value: 'velocity', label: 'Velocity', alias: ['vtl'], load: () => import('@codemirror/legacy-modes/mode/velocity').then((m) => legacy(m.velocity)) },
  { value: 'verilog', label: 'Verilog / SystemVerilog', alias: ['sv', 'systemverilog'], load: () => import('@codemirror/legacy-modes/mode/verilog').then((m) => legacy(m.verilog)) },
  { value: 'vhdl', label: 'VHDL', alias: ['vhd'], load: () => import('@codemirror/legacy-modes/mode/vhdl').then((m) => legacy(m.vhdl)) },
  { value: 'wast', label: 'WebAssembly (WAT)', alias: ['wat', 'wasm'], load: () => import('@codemirror/legacy-modes/mode/wast').then((m) => legacy(m.wast)) },
  { value: 'webidl', label: 'WebIDL', alias: [], load: () => import('@codemirror/legacy-modes/mode/webidl').then((m) => legacy(m.webIDL)) },
  { value: 'xquery', label: 'XQuery', alias: ['xq'], load: () => import('@codemirror/legacy-modes/mode/xquery').then((m) => legacy(m.xQuery)) },
  { value: 'yacas', label: 'Yacas', alias: [], load: () => import('@codemirror/legacy-modes/mode/yacas').then((m) => legacy(m.yacas)) },
  { value: 'z80', label: 'Z80 Assembly', alias: ['ez80'], load: () => import('@codemirror/legacy-modes/mode/z80').then((m) => legacy(m.z80)) },
];

export const codeLanguages = REGISTRY.map((item) =>
  LanguageDescription.of({
    name: item.label,
    alias: [...new Set([item.value, ...item.alias.map((a) => a.toLowerCase())])],
    load: item.load,
  }),
);

/** 语言选择菜单消费的只读目录（与 codeLanguages 严格同源）。 */
export const languageCatalog = REGISTRY.map(({ value, label, alias, popular }) => ({
  value,
  label,
  alias: [...alias],
  popular: !!popular,
}));

/** 把围栏别名归一成菜单使用的标准值；未知的手动输入保留原值并退化为纯文本。 */
export function canonicalLanguage(value) {
  const v = (value || '').trim().toLowerCase();
  if (!v) return '';
  const hit = REGISTRY.find(
    (x) =>
      x.value === v ||
      x.label.toLowerCase() === v ||
      x.alias.some((a) => a.toLowerCase() === v),
  );
  return hit ? hit.value : v;
}
