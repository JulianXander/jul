# Schnellstart

## Installation

### Node.js
https://nodejs.org

### jul-compiler
```shell
npm i -g jul-compiler
```

### Visual Studio Code
https://code.visualstudio.com/

### vscode-jul-language-service
TODO

## Hallo Welt (CLI)

### jul-config
jul-config.yaml anlegen mit folgendem Inhalt:
```yaml
entryFilePath: my-file.jul
targets:
  - platform: node
    outputFolder: out
```

### JUL Datei
my-file.jul anlegen mit folgendem Inhalt:
```jul
log = systemLog/write
log(§Hallo Welt§)
```

### Kompilieren
```shell
jul
```

Hat der Code Fehler, meldet `jul` sie, baut trotzdem und endet mit Exit-Code 1. Was der Code an
einer fehlerhaften Stelle tut, ist nicht festgelegt. `jul check` prüft nur und baut nichts.

### Ausführen
```shell
node out/bundle.js
```

## Hallo Welt (UI)

### jul-config
jul-config.yaml anlegen mit folgendem Inhalt:
```yaml
entryFilePath: my-file.jul
targets:
  - platform: browser
    outputFolder: out
```

### JUL Datei
my-file.jul anlegen mit folgendem Inhalt:
```jul
log = systemLog/write
value = §Hallo Welt§
log(value)
_ = runJs(js§
  document.body.innerText = §(value)
§)
```

### HTML Datei
index.html anlegen mit folgendem Inhalt:
```html
<!DOCTYPE html>
<html>

<head>
  <script defer type="text/javascript" src="out/bundle.js"></script>
</head>

<body>
</body>

</html>
```

### Kompilieren
```shell
jul
```

### Ausführen
index.html im Browser öffnen