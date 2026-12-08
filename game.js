"use strict";

const $ = (id) => document.getElementById(id);
const board = $("board");
const editor = $("code");
const tray = $("tray");
const checkDelay = 650;
const pairs = [["top", "left"], ["bottom", "right"], ["top", "right"], ["bottom", "left"]];
const edges = { top: "верхнего", bottom: "нижнего", left: "левого", right: "правого" };
const levelImages = globalThis.puzzleLevels ?? [];
let image;
let level = 4;
let levelIndex = -1;
let customImage = false;
let loadingLevel = false;
let pieces = [];
let active = null;
let cells = [];
let uploadRequest = 0;
let checkTimer;

function dimension(axis) {
  return axis === "top" || axis === "bottom" ? image.height : image.width;
}

function format(value) {
  return new Intl.NumberFormat("ru", { maximumFractionDigits: 2 }).format(value);
}

function parseRule(source) {
  const declarations = new Map();
  for (const declaration of source.replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
    if (!declaration.trim()) continue;
    const match = /^\s*([a-z]+)\s*:\s*([^:]+?)\s*$/i.exec(declaration);
    if (!match) throw new Error("Запиши каждое объявление в формате «свойство: значение;».");
    const [, name, value] = match.map((item) => item.toLowerCase());
    if (declarations.has(name)) throw new Error(`Укажи свойство ${name} только один раз.`);
    if (name === "position") {
      if (value !== "absolute") throw new Error("Для position укажи значение absolute.");
      declarations.set(name, value);
      continue;
    }
    if (!Object.hasOwn(edges, name)) throw new Error(`Свойство «${name}» здесь недоступно. Используй position и свойства отступов.`);
    const length = /^([+-]?(?:\d*\.\d+|\d+))(px|%)?$/.exec(value);
    if (!length || !Number.isFinite(Number(length[1]))) {
      throw new Error(`В «${name}: ${value}» укажи число в px или %.`);
    }
    const number = Number(length[1]);
    if (!length[2] && number !== 0) throw new Error(`В «${name}: ${value}» укажи единицу измерения: px или %.`);
    const pixels = length[2] === "%" ? number / 100 * dimension(name) : number;
    if (!Number.isFinite(pixels / dimension(name) * 100)) throw new Error(`Значение ${name} слишком велико.`);
    declarations.set(name, pixels);
  }
  if (!declarations.has("position")) throw new Error("Добавь position: absolute.");
  const vertical = ["top", "bottom"].filter((name) => declarations.has(name));
  const horizontal = ["left", "right"].filter((name) => declarations.has(name));
  if (vertical.length > 1 || horizontal.length > 1) throw new Error("Оставь только один отступ по каждой оси: top или bottom, left или right.");
  if (!vertical.length || !horizontal.length) throw new Error("Добавь один вертикальный и один горизонтальный отступ.");
  return { vertical: vertical[0], horizontal: horizontal[0], declarations };
}

function shuffle(items) {
  for (let index = items.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [items[index], items[other]] = [items[other], items[index]];
  }
  return items;
}

function paint(element, index) {
  element.style.backgroundImage = `url("${image.url}")`;
  element.style.backgroundSize = `${level * 100}% ${level * 100}%`;
  element.style.backgroundPosition = `${index % level / (level - 1) * 100}% ${Math.floor(index / level) / (level - 1) * 100}%`;
}

function ruler(id, size, property) {
  const ticks = Array.from({ length: level + 1 }, (_, index) => {
    const tick = document.createElement("span");
    tick.className = "tick";
    tick.style[property] = `${index / level * 100}%`;
    tick.textContent = format(index * size / level);
    return tick;
  });
  $(id).replaceChildren(...ticks);
}

function starterCode([vertical, horizontal]) {
  return `  position: absolute;\n  ${vertical}: 0;\n  ${horizontal}: 0;`;
}

function start() {
  clearTimeout(checkTimer);
  active = null;
  updateLevelNavigation();
  $("reference").src = image.url;
  $("size").textContent = `${level} × ${level} · ${image.width} × ${image.height} px`;
  board.style.aspectRatio = `${image.width} / ${image.height}`;
  board.parentElement.style.setProperty("--image-ratio", image.width / image.height);
  ruler("ruler-x", image.width, "left");
  ruler("ruler-y", image.height, "top");
  const grid = document.createElement("div");
  grid.className = "grid";
  grid.setAttribute("aria-hidden", "true");
  grid.style.gridTemplate = `repeat(${level}, minmax(0, 1fr)) / repeat(${level}, minmax(0, 1fr))`;
  cells = Array.from({ length: level ** 2 }, () => {
    const cell = document.createElement("div");
    cell.className = "cell";
    return cell;
  });
  grid.append(...cells);
  board.replaceChildren(grid);
  const order = shuffle(cells.map((_, index) => index));
  tray.replaceChildren();
  pieces = order.map((index, slot) => {
    const button = document.createElement("button");
    button.className = "thumb";
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-label", `Фрагмент ${slot + 1}`);
    const preview = document.createElement("span");
    preview.className = "thumb-image";
    preview.style.aspectRatio = board.style.aspectRatio;
    paint(preview, index);
    const label = document.createElement("span");
    label.className = "thumb-label";
    label.textContent = String(slot + 1).padStart(2, "0");
    button.append(preview, label);
    const pair = pairs[slot % pairs.length];
    const code = starterCode(pair);
    const piece = { index, slot, button, label, pair, code, rule: parseRule(code), hints: 0, fixed: false };
    button.addEventListener("click", () => select(piece));
    tray.append(button);
    return piece;
  });
  editor.value = "";
  $("task").textContent = "Выбери фрагмент в лотке, чтобы открыть его правило.";
  toggleEditor(true);
  say("");
  updateProgress();
}

function toggleEditor(disabled) {
  for (const id of ["code", "reset", "hint"]) $(id).disabled = disabled;
}

function say(message, tone = "") {
  const feedback = $("feedback");
  if (feedback.textContent !== message) feedback.textContent = message;
  feedback.dataset.tone = tone;
}

function select(piece) {
  clearTimeout(checkTimer);
  if (active) {
    active.code = editor.value;
    active.button.setAttribute("aria-pressed", "false");
    active.node.remove();
    cells[active.index].classList.remove("target");
  }
  active = piece;
  piece.button.setAttribute("aria-pressed", "true");
  const node = document.createElement("div");
  node.className = "piece active";
  node.setAttribute("aria-hidden", "true");
  node.style.width = node.style.height = `${100 / level}%`;
  paint(node, piece.index);
  piece.node = node;
  board.append(node);
  move(piece);
  cells[piece.index].classList.toggle("target", piece.hints >= 2);
  editor.value = piece.code;
  $("task").replaceChildren(
    `Фрагмент ${piece.slot + 1} · ${format(image.width / level)} × ${format(image.height / level)} px. Используй `,
    ...piece.pair.flatMap((edge, index) => {
      const code = document.createElement("code");
      code.textContent = edge;
      return index ? [" и ", code, "."] : [code];
    })
  );
  toggleEditor(false);
  say("");
  editor.focus();
}

function move(piece) {
  const { vertical, horizontal, declarations } = piece.rule;
  for (const name of Object.keys(edges)) piece.node.style[name] = "";
  for (const name of [vertical, horizontal]) {
    piece.node.style[name] = `${declarations.get(name) / dimension(name) * 100}%`;
  }
}

function apply() {
  if (!active) return false;
  try {
    active.rule = parseRule(editor.value);
  } catch (error) {
    say(error.message, "error");
    return false;
  }
  move(active);
  say("");
  return true;
}

async function check() {
  if (!apply()) return;
  const { index, rule, pair } = active;
  const { vertical, horizontal, declarations } = rule;
  const x = declarations.get(horizontal);
  const y = declarations.get(vertical);
  const column = index % level;
  const row = Math.floor(index / level);
  const expectedX = (horizontal === "left" ? column : level - 1 - column) * image.width / level;
  const expectedY = (vertical === "top" ? row : level - 1 - row) * image.height / level;
  const correctX = Math.abs(x - expectedX) <= 1;
  const correctY = Math.abs(y - expectedY) <= 1;
  if (!correctX || !correctY) {
    const message = correctY ? "Фрагмент на нужной высоте. Проверь горизонтальный отступ."
      : correctX ? "Фрагмент в нужном столбце. Проверь вертикальный отступ."
        : "Фрагмент пока не в нужной ячейке. Проверь оба отступа.";
    say(message, "error");
    return;
  }
  if (vertical !== pair[0] || horizontal !== pair[1]) {
    say(`Фрагмент в нужной ячейке. По условию используй ${pair.join(" и ")}.`, "error");
    return;
  }
  active.fixed = true;
  const node = active.node;
  node.classList.remove("active");
  node.classList.add("placed");
  node.style.cssText += `left:${column / level * 100}%;top:${row / level * 100}%;right:auto;bottom:auto;`;
  cells[index].classList.remove("target");
  active.button.setAttribute("aria-pressed", "false");
  active.button.setAttribute("aria-label", `Фрагмент ${active.slot + 1} готов`);
  active.button.disabled = true;
  active.label.textContent = "Готово";
  active = null;
  toggleEditor(true);
  editor.value = "";
  $("task").textContent = "Выбери следующий фрагмент.";
  say("Фрагмент на месте.", "success");
  updateProgress();
  const next = pieces.find((piece) => !piece.fixed);
  if (next) {
    next.button.focus();
  } else {
    $("task").textContent = "Все фрагменты на своих местах.";
    const animation = node.getAnimations()[0];
    if (animation) await animation.finished.catch(() => {});
    if (!board.contains(node)) return;
    $("result").src = image.url;
    $("continue").hidden = customImage || levelIndex >= levelImages.length - 1;
    $("finish").showModal();
  }
}

function updateProgress() {
  const count = pieces.filter((piece) => piece.fixed).length;
  $("score").textContent = `${count} из ${pieces.length}`;
  $("progress").max = pieces.length;
  $("progress").value = count;
  $("count").textContent = String(pieces.length - count);
}

function uploadError(message) {
  $("upload-status").textContent = message;
  $("upload-status").hidden = !message;
}

function updateLevelNavigation() {
  $("level-number").textContent = customImage ? "Своя картинка"
    : levelImages.length ? `Уровень ${Math.max(1, levelIndex + 1)} из ${levelImages.length}` : "Нет уровней";
  $("previous-level").disabled = loadingLevel || (customImage ? !levelImages.length : levelIndex <= 0);
  $("next-level").disabled = loadingLevel || customImage || levelIndex >= levelImages.length - 1;
  $("previous-level").setAttribute("aria-label", customImage ? "Вернуться к уровням" : "Предыдущий уровень");
}

async function openLevel(index) {
  const url = levelImages[index];
  if (!url || loadingLevel) return;
  const request = ++uploadRequest;
  loadingLevel = true;
  updateLevelNavigation();
  uploadError("");
  const decoded = new Image();
  decoded.src = url;
  try {
    await decoded.decode();
    if (request !== uploadRequest) return;
    if (image?.url.startsWith("blob:")) URL.revokeObjectURL(image.url);
    image = { url, width: decoded.naturalWidth, height: decoded.naturalHeight };
    levelIndex = index;
    customImage = false;
    level = Math.min(4 + index, 8);
    if ($("finish").open) $("finish").close();
    start();
  } catch {
    if (request === uploadRequest) {
      if (!image) $("task").textContent = "Выбери другую картинку.";
      uploadError(`Не удалось открыть картинку уровня ${index + 1}.`);
    }
  } finally {
    loadingLevel = false;
    updateLevelNavigation();
  }
}

$("upload").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  const request = ++uploadRequest;
  uploadError("");
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer().catch(() => new ArrayBuffer(0)));
  if (request !== uploadRequest) return;
  const jpg = header[0] === 255 && header[1] === 216 && header[2] === 255;
  const png = header[0] === 137 && String.fromCharCode(...header.slice(1, 4)) === "PNG";
  const webp = String.fromCharCode(...header.slice(0, 4)) === "RIFF" && String.fromCharCode(...header.slice(8, 12)) === "WEBP";
  if (!jpg && !png && !webp) {
    uploadError("Не удалось прочитать файл. Выбери исправное изображение JPG, PNG или WebP.");
    return;
  }
  const url = URL.createObjectURL(file);
  const decoded = new Image();
  decoded.src = url;
  try {
    await decoded.decode();
  } catch {
    URL.revokeObjectURL(url);
    if (request === uploadRequest) uploadError("Изображение повреждено или не открывается. Выбери другой файл.");
    return;
  }
  if (request !== uploadRequest) {
    URL.revokeObjectURL(url);
    return;
  }
  if (image?.url.startsWith("blob:")) URL.revokeObjectURL(image.url);
  image = { url, width: decoded.naturalWidth, height: decoded.naturalHeight };
  customImage = true;
  level = 4;
  start();
});

$("previous-level").addEventListener("click", () => openLevel(customImage ? Math.max(0, levelIndex) : levelIndex - 1));
$("next-level").addEventListener("click", () => openLevel(levelIndex + 1));
$("continue").addEventListener("click", () => {
  $("finish").close();
  openLevel(levelIndex + 1);
});
function updateFromEditor(event) {
  clearTimeout(checkTimer);
  if (!event.isComposing && apply()) checkTimer = setTimeout(check, checkDelay);
}

editor.addEventListener("input", updateFromEditor);
editor.addEventListener("compositionstart", () => clearTimeout(checkTimer));
editor.addEventListener("compositionend", updateFromEditor);
$("reset").addEventListener("click", () => {
  clearTimeout(checkTimer);
  editor.value = starterCode(active.pair);
  apply();
  say("Фрагмент возвращён в исходное положение.");
});
$("hint").addEventListener("click", () => {
  active.hints++;
  if (active.hints === 1) {
    const [vertical, horizontal] = active.pair;
    say(`Для ${vertical} считай от ${edges[vertical]} края поля, для ${horizontal} — от ${edges[horizontal]}. Нажми ещё раз, чтобы увидеть ячейку.`);
  } else {
    cells[active.index].classList.add("target");
    say(`Нужная ячейка выделена. Строка ${Math.floor(active.index / level) + 1}, столбец ${active.index % level + 1}, считая сверху и слева.`);
  }
});
$("replay").addEventListener("click", () => {
  $("finish").close();
  start();
  pieces[0].button.focus();
});
$("new-image").addEventListener("click", () => {
  $("finish").close();
  $("upload").focus();
  $("file").click();
});
toggleEditor(true);
updateLevelNavigation();
$("task").textContent = levelImages.length ? "Загружаем первую картинку…" : "В папке img нет картинок для уровней.";
if (levelImages.length) openLevel(0);
