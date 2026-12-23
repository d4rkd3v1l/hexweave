/**
 * Tiny DOM stub for importing browser modules under node:test. Covers only the
 * elements and methods the HexWeave editor and live page touch.
 */

export function createFakeElement(tag = "div", id = "") {
  const listeners = new Map();
  const attributes = new Map();
  const slots = new Map();
  const classes = new Set();
  const element = {
    tagName: String(tag).toUpperCase(),
    id,
    parentNode: null,
    children: [],
    style: {},
    dataset: {},
    value: "",
    checked: false,
    disabled: false,
    hidden: false,
    textContent: "",
    title: "",
    type: "",
    width: 0,
    height: 0,
    scrollLeft: 0,
    scrollWidth: 0,
    clientWidth: 800,
    offsetLeft: 0,
    offsetWidth: 0,
    get className() {
      return element._className ?? "";
    },
    set className(value) {
      element._className = String(value);
    },
    classList: {
      add(...names) {
        names.forEach((name) => classes.add(name));
      },
      remove(...names) {
        names.forEach((name) => classes.delete(name));
      },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) classes.delete(name);
          else classes.add(name);
        } else if (force) {
          classes.add(name);
        } else {
          classes.delete(name);
        }
      },
      contains(name) {
        return classes.has(name);
      },
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
      if (name === "class") element._className = String(value);
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    append(...nodes) {
      for (const node of nodes) {
        if (!node) continue;
        if (typeof node === "string") {
          element.textContent += node;
          continue;
        }
        node.parentNode = element;
        element.children.push(node);
      }
      return element;
    },
    insertBefore(node, reference) {
      node.parentNode = element;
      const index = reference ? element.children.indexOf(reference) : -1;
      if (index < 0) element.children.push(node);
      else element.children.splice(index, 0, node);
      return node;
    },
    remove() {
      if (!element.parentNode) return;
      const index = element.parentNode.children.indexOf(element);
      if (index >= 0) element.parentNode.children.splice(index, 1);
      element.parentNode = null;
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    dispatch(type, event = {}) {
      const payload = { preventDefault() {}, stopPropagation() {}, ...event };
      for (const listener of listeners.get(type) ?? []) listener(payload);
    },
    querySelector(selector) {
      if (!slots.has(selector)) {
        const child = createFakeElement("div");
        child.parentNode = element;
        slots.set(selector, child);
      }
      return slots.get(selector);
    },
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    focus() {},
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 100, height: 20, right: 100, bottom: 20 };
    },
    getContext() {
      if (String(tag).toLowerCase() !== "canvas") return null;
      if (!element._ctx) {
        element._ctx = {
          canvas: element,
          fillRect() {},
          beginPath() {},
          arc() {},
          fill() {},
          stroke() {},
          drawImage() {},
          getImageData(x, y, width, height) {
            return { width, height, data: new Uint8ClampedArray(width * height * 4) };
          },
        };
      }
      return element._ctx;
    },
  };
  Object.defineProperty(element, "innerHTML", {
    get() {
      return "";
    },
    set(value) {
      if (value === "") element.children.length = 0;
    },
  });
  return element;
}

export function installFakeDom({
  widgets = [],
  savedLayout = null,
  storageValues = {},
  properties = {},
} = {}) {
  const elements = new Map();
  const getElement = (id) => {
    if (!elements.has(id)) {
      const tag = id === "preview" || id === "live-canvas" ? "canvas" : "div";
      elements.set(id, createFakeElement(tag, id));
    }
    return elements.get(id);
  };

  const tools = ["paint", "erase", "line", "box", "fill", "text"].map((tool) => {
    const button = createFakeElement("button");
    button.dataset.tool = tool;
    return button;
  });
  const cards = new Map();
  const cardList = widgets.map((id) => {
    const card = createFakeElement("section");
    card.dataset.widget = id;
    card.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 300,
      height: 200,
      right: 300,
      bottom: 200,
    });
    cards.set(id, card);
    return card;
  });
  const layout = getElement("layout");
  layout.querySelectorAll = (selector) => (selector === ".widget" ? cardList : []);
  layout.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 1200,
    height: 800,
    right: 1200,
    bottom: 800,
  });

  const document = {
    documentElement: createFakeElement("html"),
    createElement(tag) {
      return createFakeElement(tag);
    },
    querySelector(selector) {
      return selector.startsWith("#") ? getElement(selector.slice(1)) : null;
    },
    querySelectorAll(selector) {
      return selector === "[data-tool]" ? tools : [];
    },
    addEventListener() {},
  };
  document.documentElement.dataset.theme = "dark";

  const windowListeners = new Map();
  const window = {
    confirm: () => true,
    matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({
      paddingLeft: "0",
      paddingRight: "0",
      paddingTop: "0",
      paddingBottom: "0",
    }),
    addEventListener(type, listener) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(listener);
    },
    removeEventListener() {},
  };

  const values = new Map(Object.entries(storageValues));
  const localStorage = {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
  };

  const preview = getElement("preview");
  preview.width = 900;
  preview.height = 900;
  preview.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 900,
    height: 900,
    right: 900,
    bottom: 900,
  });
  const strip = getElement("frame-strip");
  strip.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 800,
    height: 100,
    right: 800,
    bottom: 100,
  });

  const defaults = {
    color: "#ffffff",
    fps: "10",
    "led-size": "1",
    brightness: "1",
    "text-content": "HEXWEAVE",
    "text-height": "7",
    "text-speed": "2",
    "text-direction": "left",
    "text-font": "auto",
    "image-fit": "fit",
    "image-sample": "bilinear",
  };
  for (const [id, value] of Object.entries(defaults)) getElement(id).value = value;
  for (const [id, props] of Object.entries(properties)) Object.assign(getElement(id), props);

  if (savedLayout) {
    localStorage.setItem("hexweave-layout", JSON.stringify(savedLayout));
  }

  Object.defineProperty(globalThis, "window", { value: window, configurable: true });
  Object.defineProperty(globalThis, "document", { value: document, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  // Node 26 exposes BroadcastChannel; keep editor import from opening a live port.
  Object.defineProperty(globalThis, "BroadcastChannel", {
    value: undefined,
    configurable: true,
  });

  return { elements, cards, storage: localStorage, window, document, getElement };
}
