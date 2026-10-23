import React from "react";
import ReactDOM from "react-dom";
import { createRoot, Root } from "react-dom/client";

const SECRET_INTERNALS = "__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED";
const CLIENT_INTERNALS = "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";

/**
 * 控制台 SDK 打包了一份 React 16 的 jsx-runtime：
 * 初始化时读取 ReactCurrentOwner，创建的元素符号是 react.element，ref 挂在元素上。
 * React 19 改成了 client internals、react.transitional.element，并且只认 props.ref。
 */
function installReact19SdkCompat(react: any) {
  if (!String(react?.version || "").startsWith("19")) {
    return;
  }

  const clientInternals = react[CLIENT_INTERNALS];
  if (clientInternals && !react[SECRET_INTERNALS]) {
    const reactCurrentOwner = {};
    Object.defineProperty(reactCurrentOwner, "current", {
      configurable: true,
      enumerable: true,
      get: () => clientInternals.A,
      set: (owner) => {
        clientInternals.A = owner;
      },
    });
    react[SECRET_INTERNALS] = { ReactCurrentOwner: reactCurrentOwner };
  }

  const nativeSymbolFor = Symbol.for;
  const transitionalElement = nativeSymbolFor("react.transitional.element");
  if (nativeSymbolFor("react.element") !== transitionalElement) {
    Symbol.for = ((key: string) =>
      key === "react.element" ? transitionalElement : nativeSymbolFor(key)) as typeof Symbol.for;
  }

  const nativeHasOwn = Object.prototype.hasOwnProperty;
  if (!(nativeHasOwn as any).__react19SdkCompat) {
    const patchedHasOwn = function hasOwnProperty(this: object, prop: PropertyKey) {
      if (
        prop === "ref" &&
        this &&
        (this as any).key === true &&
        (this as any).ref === true &&
        (this as any).__self === true &&
        (this as any).__source === true
      ) {
        return false;
      }
      return nativeHasOwn.call(this, prop);
    };
    (patchedHasOwn as any).__react19SdkCompat = true;
    Object.prototype.hasOwnProperty = patchedHasOwn;
  }
}

function findHostNode(fiber: any) {
  let node = fiber;
  while (node) {
    // HostComponent = 5, HostText = 6
    if (node.tag === 5 || node.tag === 6) {
      return node.stateNode || null;
    }
    node = node.child;
  }
  return null;
}

function findDOMNode(componentOrElement: any) {
  if (componentOrElement == null) {
    return null;
  }
  if (typeof componentOrElement.nodeType === "number") {
    return componentOrElement;
  }
  return findHostNode(componentOrElement._reactInternals);
}

const legacyRoots = new WeakMap<Element | DocumentFragment, Root>();

function legacyRender(element: React.ReactNode, container: Element | DocumentFragment, callback?: () => void) {
  let root = legacyRoots.get(container);
  if (!root) {
    root = createRoot(container);
    legacyRoots.set(container, root);
  }
  root.render(element);
  if (typeof callback === "function") {
    queueMicrotask(callback);
  }
  return null;
}

function legacyUnmount(container: Element | DocumentFragment) {
  const root = legacyRoots.get(container);
  if (!root) {
    return false;
  }
  root.unmount();
  legacyRoots.delete(container);
  return true;
}

function legacyFlushControlled(fn: () => void) {
  if (typeof ReactDOM.flushSync === "function") {
    ReactDOM.flushSync(fn);
    return;
  }
  fn();
}

/**
 * React 19 会把 href/src 上的 javascript: 换成一段会抛错的脚本。
 * 控制台 SDK 只用 javascript:; / javascript:void(0) 当占位，点击本应无操作。
 * 这里只改写 React 自己换上的那条固定字符串，真正的脚本地址不会被放行。
 * https://github.com/facebook/react/pull/28615
 */
const REACT19_BLOCKED_JAVASCRIPT_URL =
  "javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')";

function rewriteBlockedJavascriptUrl(value: unknown) {
  return value === REACT19_BLOCKED_JAVASCRIPT_URL ? "javascript:;" : value;
}

function installJavascriptUrlPlaceholderCompat() {
  const nativeSetAttribute = Element.prototype.setAttribute;
  if ((nativeSetAttribute as any).__react19SdkCompat) {
    return;
  }
  const patchedSetAttribute = function setAttribute(this: Element, name: string, value: string) {
    return nativeSetAttribute.call(this, name, rewriteBlockedJavascriptUrl(value) as string);
  };
  (patchedSetAttribute as any).__react19SdkCompat = true;
  Element.prototype.setAttribute = patchedSetAttribute;

  const nativeSetAttributeNS = Element.prototype.setAttributeNS;
  Element.prototype.setAttributeNS = function setAttributeNS(
    namespace: string | null,
    name: string,
    value: string,
  ) {
    return nativeSetAttributeNS.call(this, namespace, name, rewriteBlockedJavascriptUrl(value) as string);
  };
}

function installLegacyReactDom(reactDom: any) {
  if (typeof reactDom.findDOMNode !== "function") {
    reactDom.findDOMNode = findDOMNode;
  }
  // React 19 删除了命令式挂载。SDK 的 Modal / message / notification 仍用这一对 API。
  // https://github.com/facebook/react/releases/tag/v19.0.0
  if (typeof reactDom.render !== "function") {
    reactDom.render = legacyRender;
  }
  if (typeof reactDom.unmountComponentAtNode !== "function") {
    reactDom.unmountComponentAtNode = legacyUnmount;
  }
  if (typeof reactDom.hydrate !== "function") {
    reactDom.hydrate = legacyRender;
  }
  // Slate 组合输入在模块初始化时取走这个函数。React 19 已删除，公开替代是 flushSync。
  if (typeof reactDom.unstable_flushControlled !== "function") {
    reactDom.unstable_flushControlled = legacyFlushControlled;
  }
  // createPortal 仍由 react-dom 导出，符号仍是 react.portal，SDK 的 19 处调用走的就是这个导出。
  installJavascriptUrlPlaceholderCompat();
}

export function initSupport() {
  installReact19SdkCompat(React);
  installLegacyReactDom(ReactDOM);
  if (!window.React16) {
    window.React16 = React;
    window.ReactDOM16 = ReactDOM;
  }
}
