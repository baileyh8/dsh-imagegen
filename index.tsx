import { ImageGallery } from '@deepseek-ai/dsh-client-ui-attachment'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ToolCallBlock, ClientContext, SessionId } from '@deepseek-ai/dsh-client-runtime/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './locale-types.d.ts'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'

const TOOL_NAME = 'generate_image'
const DOWNLOAD_META_KEY = '$dshImagegen'
type Translate = TranslateNS<'conversation'>
type ImagegenTranslate = TranslateNS<'dsh-imagegen'>
type ImagegenToolViewProps = ToolCallViewProps

type DownloadGrant = {
  attachmentId?: string
  name: string
  url: string
}

function imageRefsOf(block: ToolCallBlock): readonly ImageAttachmentRef[] {
  if (!('kind' in block) || block.isError) return []
  return block.content.flatMap(content => content.type === 'image' && content.attachment !== undefined ? [content.attachment] : [])
}

function imageLabels(t: Translate) {
  return {
    image: t('image.label'),
    open: t('image.openOriginal'),
    openNamed: (label: string) => t('image.openOriginalLabel', { label }),
    loading: t('image.loading'),
    loadFailed: t('image.loadFailed'),
    lightbox: {
      dialog: t('image.preview'),
      close: t('image.closePreview'),
    },
  }
}

function downloadGrantsOf(block: ToolCallBlock): readonly DownloadGrant[] {
  if (!('kind' in block) || block.isError || typeof block.meta !== 'object' || block.meta === null || Array.isArray(block.meta)) return []
  const envelope = (block.meta as Record<string, unknown>)[DOWNLOAD_META_KEY]
  if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) return []
  const grants = (envelope as Record<string, unknown>).downloads
  if (!Array.isArray(grants)) return []
  return grants.flatMap(entry => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return []
    const grant = entry as Record<string, unknown>
    if (typeof grant.name !== 'string' || typeof grant.url !== 'string') return []
    return [{
      ...(typeof grant.attachmentId === 'string' ? { attachmentId: grant.attachmentId } : {}),
      name: grant.name,
      url: grant.url,
    }]
  })
}

function DownloadLinks({ block, t }: { block: ToolCallBlock; t: ImagegenTranslate }) {
  const grants = downloadGrantsOf(block)
  if (grants.length === 0) return null
  return (
    <div className="dsh-imagegen-downloads">
      {grants.map((grant, index) => (
        <a key={`${grant.attachmentId ?? grant.name}-${index}`} href={grant.url} download={grant.name} target="_blank" rel="noreferrer">
          {t('downloadImage')}{grants.length > 1 ? ` ${index + 1}` : ''}
        </a>
      ))}
    </div>
  )
}

function textOf(block: ToolCallBlock): string {
  if (!('kind' in block)) return ''
  return block.content.flatMap(content => content.type === 'text' ? [content.text] : []).join('\n')
}

function ImagegenToolView({ block, t, downloadT, loadImage }: ImagegenToolViewProps & { t: Translate; downloadT: ImagegenTranslate; loadImage: (attachment: ImageAttachmentRef) => Promise<string> }) {
  const images = imageRefsOf(block)
  const downloads = downloadGrantsOf(block)
  const text = textOf(block)
  const pending = !('kind' in block)
  if (images.length === 0 && downloads.length === 0 && text === '' && !pending) return null
  return (
    <div className="dsh-imagegen-toolview">
      {pending ? <div className="dsh-imagegen-pending">{downloadT('generating')}</div> : null}
      {images.length > 0 ? <ImageGallery images={images.map(attachment => ({ attachment }))} load={loadImage} align="start" labels={imageLabels(t)} /> : null}
      {text !== '' ? <div className="dsh-imagegen-paths">{text}</div> : null}
      {downloads.length > 0 ? <DownloadLinks block={block} t={downloadT} /> : null}
    </div>
  )
}

const CSS = `
.dsh-imagegen-downloads{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.dsh-imagegen-downloads a{display:inline-flex;align-items:center;border:1px solid var(--dsw-alias-border-l2,#d9d9d9);border-radius:6px;padding:4px 10px;color:var(--dsw-alias-label-link,#3b70d9);font-size:13px;text-decoration:none}
.dsh-imagegen-downloads a:hover{background:var(--dsw-alias-bg-layer-2,#f6f7f9)}
`

function installStyles(): () => void {
  const id = '@dsh-external/dsh-imagegen/client'
  if (document.querySelector(`style[data-plugin-css="${id}"]`) !== null) return () => {}
  const style = document.createElement('style')
  style.dataset.pluginCss = id
  style.textContent = CSS
  document.head.appendChild(style)
  return () => style.remove()
}

const en = {
  downloadImage: 'Download image',
  generating: 'Generating image',
}
const zh = {
  downloadImage: '下载图片',
  generating: '正在生成图片',
}

export const inject = ['slots', 'locale']

export function apply(ctx: ClientContext): void {
  ctx.effect(installStyles, 'dsh-imagegen: styles')
  ctx.effect(() => ctx.locale.register('dsh-imagegen', { en, zh }), 'dsh-imagegen: locale')
  const conversation = ctx.get('conversation') as unknown as {
    resolveImage(sessionId: SessionId, attachment: ImageAttachmentRef): Promise<string>
  }
  const t = ctx.locale.bind('conversation') as Translate
  const downloadT = ctx.locale.bind('dsh-imagegen') as ImagegenTranslate

  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview',
    key: TOOL_NAME,
    locale: 'conversation',
  }, (props: ImagegenToolViewProps) => {
    const loadImage = (attachment: ImageAttachmentRef): Promise<string> => conversation.resolveImage(props.sessionId, attachment)
    return <ImagegenToolView {...props} t={t} downloadT={downloadT} loadImage={loadImage} />
  }))
}
