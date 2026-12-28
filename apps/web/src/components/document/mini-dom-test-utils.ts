/**
 * The smallest DOM React's client renderer needs, for the few tests that must see a page change
 * after its first render (effects, fetches, a second render). The web tests run without a browser
 * and without a DOM library, so everything else is rendered to HTML (`renderPage`).
 *
 * Only what `react-dom/client` calls while it creates, updates and removes elements, and what
 * Radix's checkbox reads when it is shown. There is no layout, focus or event dispatch: a test acts
 * through the handlers a page gave its components.
 * Test-only: imported by `client-render-test-utils.tsx`.
 */
const XHTML = 'http://www.w3.org/1999/xhtml';

/** There is nothing to listen to: tests never dispatch DOM events. */
function ignoreListener(): undefined {
  return undefined;
}

/**
 * There are no style sheets, so no element is animated. Radix's `Presence` (a checkbox's tick, for
 * one) reads this from every element it shows; without an animation it removes them at once.
 */
function miniComputedStyle(): { readonly animationName: string; readonly display: string } {
  return { animationName: 'none', display: 'block' };
}

/** There is no layout, so no element ever changes size. */
export class MiniResizeObserver {
  readonly observe = ignoreListener;
  readonly unobserve = ignoreListener;
  readonly disconnect = ignoreListener;
}

export class MiniText {
  readonly nodeType = 3;
  readonly nodeName = '#text';
  readonly ownerDocument: MiniDocument;
  parentNode: MiniElement | null = null;
  nodeValue: string;

  constructor(ownerDocument: MiniDocument, text: string) {
    this.ownerDocument = ownerDocument;
    this.nodeValue = text;
  }

  get textContent(): string {
    return this.nodeValue;
  }

  get nextSibling(): MiniNode | null {
    return siblingAfter(this);
  }
}

export class MiniElement {
  readonly nodeType = 1;
  readonly nodeName: string;
  readonly tagName: string;
  readonly namespaceURI: string;
  readonly ownerDocument: MiniDocument;
  readonly childNodes: MiniNode[] = [];
  readonly style = { setProperty: ignoreListener };
  readonly addEventListener = ignoreListener;
  readonly removeEventListener = ignoreListener;
  parentNode: MiniElement | null = null;
  onclick: unknown = null;
  /** React sets an input's value as a property. */
  value: string | undefined = undefined;
  readonly #attributes = new Map<string, string>();

  constructor(ownerDocument: MiniDocument, name: string, namespace: string) {
    this.ownerDocument = ownerDocument;
    this.namespaceURI = namespace;
    this.nodeName = namespace === XHTML ? name.toUpperCase() : name;
    this.tagName = this.nodeName;
  }

  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): MiniNode | null {
    return this.childNodes.at(-1) ?? null;
  }

  get nextSibling(): MiniNode | null {
    return siblingAfter(this);
  }

  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join('');
  }

  set textContent(text: string) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    if (text !== '') this.appendChild(this.ownerDocument.createTextNode(text));
  }

  appendChild(child: MiniNode): MiniNode {
    return this.insertBefore(child, null);
  }

  insertBefore(child: MiniNode, before: MiniNode | null): MiniNode {
    child.parentNode?.removeChild(child);
    const at = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    if (at < 0) throw new Error('insertBefore: the reference node is not a child.');
    this.childNodes.splice(at, 0, child);
    child.parentNode = this;
    return child;
  }

  removeChild(child: MiniNode): MiniNode {
    const at = this.childNodes.indexOf(child);
    if (at < 0) throw new Error('removeChild: the node is not a child.');
    this.childNodes.splice(at, 1);
    child.parentNode = null;
    return child;
  }

  getAttribute(name: string): string | null {
    return this.#attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.#attributes.has(name);
  }

  setAttribute(name: string, value: unknown): void {
    this.#attributes.set(name, String(value));
  }

  setAttributeNS(_namespace: string, name: string, value: unknown): void {
    this.setAttribute(name, value);
  }

  removeAttribute(name: string): void {
    this.#attributes.delete(name);
  }

  /** This element or the nearest one around it with this tag name (no other selectors). */
  closest(tag: string): MiniElement | null {
    if (!/^[a-z][a-z0-9]*$/i.test(tag)) throw new Error(`closest: "${tag}" is not a tag name.`);
    const wanted = tag.toLowerCase();
    if (this.nodeName.toLowerCase() === wanted) return this;
    return this.parentNode?.closest(tag) ?? null;
  }

  /** Every element below this one, in document order. */
  descendants(): MiniElement[] {
    return this.childNodes.flatMap((child) =>
      child instanceof MiniElement ? [child, ...child.descendants()] : [],
    );
  }
}

export type MiniNode = MiniElement | MiniText;

/** React asks whether the focused element is an iframe; nothing is ever focused here. */
class MiniIframe extends MiniElement {}

/** Radix sets `checked` through the setter of the input's prototype, as a browser has it. */
class MiniInput extends MiniElement {
  #checked = false;

  get checked(): boolean {
    return this.#checked;
  }

  set checked(checked: boolean) {
    this.#checked = checked;
  }

  /** Nothing listens (see `ignoreListener`). */
  dispatchEvent(): boolean {
    return true;
  }
}

export class MiniDocument {
  readonly nodeType = 9;
  readonly nodeName = '#document';
  readonly addEventListener = ignoreListener;
  readonly removeEventListener = ignoreListener;
  /**
   * The global `window` while client rendering. It has no `document` and no `addEventListener` on
   * purpose: libraries that look for a browser keep their server behaviour (no timers, no focus or
   * online listeners).
   */
  readonly defaultView = {
    event: undefined,
    HTMLIFrameElement: MiniIframe,
    HTMLInputElement: MiniInput,
    ResizeObserver: MiniResizeObserver,
    getComputedStyle: miniComputedStyle,
    location: { origin: 'http://localhost', href: 'http://localhost/' },
  };

  createElement(name: string): MiniElement {
    if (name === 'input') return new MiniInput(this, name, XHTML);
    return new MiniElement(this, name, XHTML);
  }

  createElementNS(namespace: string, name: string): MiniElement {
    return new MiniElement(this, name, namespace);
  }

  createTextNode(text: string): MiniText {
    return new MiniText(this, text);
  }
}

function siblingAfter(node: MiniNode): MiniNode | null {
  const siblings = node.parentNode?.childNodes ?? [];
  return siblings[siblings.indexOf(node) + 1] ?? null;
}
