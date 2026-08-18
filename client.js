window.__ModuleLoader__.load({ id: '@dsh-external/dsh-imagegen', factory: (require) => { var module = { exports: {} }; var exports = module.exports;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// index.tsx
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);
var import_dsh_client_ui_attachment = require("@deepseek-ai/dsh-client-ui-attachment");
var import_jsx_runtime = require("react/jsx-runtime");
var TOOL_NAME = "generate_image";
var DOWNLOAD_META_KEY = "$dshImagegen";
function imageRefsOf(block) {
  if (!("kind" in block) || block.isError) return [];
  return block.content.flatMap((content) => content.type === "image" && content.attachment !== void 0 ? [content.attachment] : []);
}
function imageLabels(t) {
  return {
    image: t("image.label"),
    open: t("image.openOriginal"),
    openNamed: (label) => t("image.openOriginalLabel", { label }),
    loading: t("image.loading"),
    loadFailed: t("image.loadFailed"),
    lightbox: {
      dialog: t("image.preview"),
      close: t("image.closePreview")
    }
  };
}
function downloadGrantsOf(block) {
  if (!("kind" in block) || block.isError || typeof block.meta !== "object" || block.meta === null || Array.isArray(block.meta)) return [];
  const envelope = block.meta[DOWNLOAD_META_KEY];
  if (typeof envelope !== "object" || envelope === null || Array.isArray(envelope)) return [];
  const grants = envelope.downloads;
  if (!Array.isArray(grants)) return [];
  return grants.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return [];
    const grant = entry;
    if (typeof grant.name !== "string" || typeof grant.url !== "string") return [];
    return [{
      ...typeof grant.attachmentId === "string" ? { attachmentId: grant.attachmentId } : {},
      name: grant.name,
      url: grant.url
    }];
  });
}
function DownloadLinks({ block, t }) {
  const grants = downloadGrantsOf(block);
  if (grants.length === 0) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-imagegen-downloads", children: grants.map((grant, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("a", { href: grant.url, download: grant.name, target: "_blank", rel: "noreferrer", children: [
    t("downloadImage"),
    grants.length > 1 ? ` ${index + 1}` : ""
  ] }, `${grant.attachmentId ?? grant.name}-${index}`)) });
}
function textOf(block) {
  if (!("kind" in block)) return "";
  return block.content.flatMap((content) => content.type === "text" ? [content.text] : []).join("\\n");
}
function ImagegenToolView({ block, t, downloadT, loadImage }) {
  const images = imageRefsOf(block);
  const downloads = downloadGrantsOf(block);
  const text = textOf(block);
  const pending = !("kind" in block);
  if (images.length === 0 && downloads.length === 0 && text === "" && !pending) return null;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-imagegen-toolview", children: [
    pending ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-imagegen-pending", children: downloadT("generating") }) : null,
    images.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_dsh_client_ui_attachment.ImageGallery, { images: images.map((attachment) => ({ attachment })), load: loadImage, align: "start", labels: imageLabels(t) }) : null,
    text !== "" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-imagegen-paths", children: text }) : null,
    downloads.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DownloadLinks, { block, t: downloadT }) : null
  ] });
}
var CSS = `
.dsh-imagegen-downloads{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.dsh-imagegen-downloads a{display:inline-flex;align-items:center;border:1px solid var(--dsw-alias-border-l2,#d9d9d9);border-radius:6px;padding:4px 10px;color:var(--dsw-alias-label-link,#3b70d9);font-size:13px;text-decoration:none}
.dsh-imagegen-downloads a:hover{background:var(--dsw-alias-bg-layer-2,#f6f7f9)}
`;
function installStyles() {
  const id = "@dsh-external/dsh-imagegen/client";
  if (document.querySelector(`style[data-plugin-css="${id}"]`) !== null) return () => {
  };
  const style = document.createElement("style");
  style.dataset.pluginCss = id;
  style.textContent = CSS;
  document.head.appendChild(style);
  return () => style.remove();
}
var en = {
  downloadImage: "Download image",
  generating: "Generating image",
  generatedPath: "Generated image path"
};
var zh = {
  downloadImage: "\u4E0B\u8F7D\u56FE\u7247",
  generating: "\u6B63\u5728\u751F\u6210\u56FE\u7247",
  generatedPath: "\u751F\u6210\u56FE\u7247\u8DEF\u5F84"
};
var inject = ["slots", "locale"];
function apply(ctx) {
  ctx.effect(installStyles, "dsh-imagegen: styles");
  ctx.effect(() => ctx.locale.register("dsh-imagegen", { en, zh }), "dsh-imagegen: locale");
  const conversation = ctx.get("conversation");
  const t = ctx.locale.bind("conversation");
  const downloadT = ctx.locale.bind("dsh-imagegen");
  ctx.slots.inject("tool.call.toolview", () => ctx.slots.register({
    name: "tool.call.toolview",
    key: TOOL_NAME,
    locale: "conversation"
  }, (props) => {
    const loadImage = (attachment) => conversation.resolveImage(props.sessionId, attachment);
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ImagegenToolView, { ...props, t, downloadT, loadImage });
  }));
}
return module.exports; } });
//# sourceMappingURL=client.js.map
