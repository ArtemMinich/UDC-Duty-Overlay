const { widget } = figma
const { AutoLayout, Text, Image, useSyncedState, usePropertyMenu, useEffect } = widget

declare const btoa: (data: string) => string

type DutyEntry = {
  id: string
  groupId?: string
  name: string
  iconNodeId?: string
  iconSrc?: string
}

type DutyGroup = {
  id: string
  name: string
  iconNodeId?: string
  iconSrc?: string
}

type DutySchedule = Record<string, DutyEntry[]>
type ImageSize = { width: number; height: number }

type IncomingDutyEntry = DutyEntry
type IncomingDutyGroup = DutyGroup

type IncomingSave = {
  type: 'save-settings'
  imageSrc?: string
  imageSize?: ImageSize
  scale: number
  groups?: IncomingDutyGroup[]
  schedule: Record<string, IncomingDutyEntry[]>
}

type IncomingMessage =
  | IncomingSave
  | { type: 'close' }
  | { type: 'get-selection' }
  | { type: 'get-node-icon'; requestId: string; nodeId: string }

const C = {
  bg: '#2A3958',
  panel: '#344564',
  panel2: '#405273',
  border: '#526683',
  text: '#F8FBFA',
  muted: '#C7D0DA',
  accent: '#F19301',
  accent2: '#F8FBFA',
  danger: '#671318',
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const W = 720
const ICON_SIZE = 42
const DEFAULT_IMAGE_SIZE: ImageSize = { width: 16, height: 9 }

function s(v: number, scale: number): number {
  return Math.max(1, v * scale)
}

function lastSundayUtcMs(year: number, month: number): number {
  const date = new Date(Date.UTC(year, month + 1, 0, 1, 0, 0, 0))
  date.setUTCDate(date.getUTCDate() - date.getUTCDay())
  return date.getTime()
}

function kyivOffsetHours(utcMs: number): number {
  const year = new Date(utcMs).getUTCFullYear()
  const dstStart = lastSundayUtcMs(year, 2)
  const dstEnd = lastSundayUtcMs(year, 9)
  return utcMs >= dstStart && utcMs < dstEnd ? 3 : 2
}

function kyivDate(utcMs: number): Date {
  return new Date(utcMs + kyivOffsetHours(utcMs) * 60 * 60 * 1000)
}

function todayKey(): string {
  return String(kyivDate(Date.now()).getUTCDay())
}

function kyivDateStamp(utcMs: number): string {
  const date = kyivDate(utcMs)
  return `${date.getUTCFullYear()}-${date.getUTCMonth() + 1}-${date.getUTCDate()}`
}

function nextMidnightDelay(): number {
  const nowMs = Date.now()
  const currentDate = kyivDateStamp(nowMs)
  let low = 1000
  let high = 36 * 60 * 60 * 1000

  while (kyivDateStamp(nowMs + high) === currentDate) {
    high += 12 * 60 * 60 * 1000
  }

  for (let i = 0; i < 30; i++) {
    const mid = Math.floor((low + high) / 2)
    if (kyivDateStamp(nowMs + mid) === currentDate) low = mid + 1
    else high = mid
  }

  return Math.max(1000, high + 2000)
}

function normalizeGroups(input: IncomingDutyGroup[]): DutyGroup[] {
  return (input || [])
    .map((g) => ({
      id: g.id || Date.now().toString(36) + Math.random().toString(36).slice(2),
      name: (g.name || '').trim(),
      iconNodeId: g.iconNodeId,
      iconSrc: g.iconSrc,
    }))
    .filter((g) => g.name || g.iconNodeId || g.iconSrc)
}

function normalizeSchedule(input: Record<string, IncomingDutyEntry[]>, groups: DutyGroup[]): DutySchedule {
  const groupById: Record<string, DutyGroup> = {}
  groups.forEach((g) => {
    groupById[g.id] = g
  })

  const out: DutySchedule = {}
  for (let d = 0; d < 7; d++) {
    const key = String(d)
    out[key] = (input[key] || [])
      .map((e) => {
        const group = e.groupId ? groupById[e.groupId] : undefined
        return {
          id: e.id || Date.now().toString(36) + Math.random().toString(36).slice(2),
          groupId: e.groupId,
          name: (group ? group.name : e.name || '').trim(),
          iconNodeId: group ? group.iconNodeId : e.iconNodeId,
          iconSrc: group ? group.iconSrc : e.iconSrc,
        }
      })
      .filter((e) => e.name || e.iconNodeId || e.iconSrc)
  }
  return out
}

function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    const part = bytes.subarray(i, i + chunk)
    out += String.fromCharCode.apply(null, Array.from(part))
  }
  return btoa(out)
}

function nodeHasEffects(node: SceneNode): node is SceneNode & { effects: ReadonlyArray<Effect> } {
  return 'effects' in node
}

function cloneSceneNode(node: SceneNode): SceneNode | undefined {
  if (!('clone' in node)) return undefined
  return (node as SceneNode & { clone: () => SceneNode }).clone()
}

async function exportNodeImage(
  nodeId?: string,
  fallback?: string,
  stripEffects = false,
  exportSettings: ExportSettingsImage = { format: 'PNG', constraint: { type: 'SCALE', value: 2 } }
): Promise<string | undefined> {
  if (!nodeId) return fallback
  let temporaryNode: SceneNode | undefined
  try {
    const node = await figma.getNodeByIdAsync(nodeId)
    if (!node || node.type === 'DOCUMENT' || node.type === 'PAGE' || !('exportAsync' in node)) return fallback
    const sceneNode = node as SceneNode
    let exportTarget = sceneNode

    if (stripEffects && nodeHasEffects(sceneNode) && sceneNode.effects.length > 0) {
      const clone = cloneSceneNode(sceneNode)
      if (clone) {
        temporaryNode = clone
        figma.currentPage.appendChild(clone)
        if ('x' in clone) clone.x = -100000
        if ('y' in clone) clone.y = -100000
        if (nodeHasEffects(clone)) clone.effects = []
        exportTarget = clone
      }
    }

    const bytes = await exportTarget.exportAsync(exportSettings)
    return 'data:image/png;base64,' + bytesToBase64(bytes)
  } catch (_) {
    return fallback
  } finally {
    if (temporaryNode && !temporaryNode.removed) temporaryNode.remove()
  }
}

async function exportNodeIcon(nodeId?: string, fallback?: string): Promise<string | undefined> {
  return exportNodeImage(nodeId, fallback, true)
}

async function normalizeGroupsAsync(input: IncomingDutyGroup[]): Promise<DutyGroup[]> {
  const base = normalizeGroups(input)
  for (let i = 0; i < base.length; i++) {
    const group = base[i]
    if (group.iconNodeId && !group.iconSrc) group.iconSrc = await exportNodeIcon(group.iconNodeId)
  }
  return base
}

async function normalizeScheduleAsync(input: Record<string, IncomingDutyEntry[]>, groups: DutyGroup[]): Promise<DutySchedule> {
  const base = normalizeSchedule(input, groups)
  for (let d = 0; d < 7; d++) {
    const key = String(d)
    for (let i = 0; i < base[key].length; i++) {
      const e = base[key][i]
      if (e.iconNodeId && !e.iconSrc) e.iconSrc = await exportNodeIcon(e.iconNodeId)
    }
  }
  return base
}

function DutyChip({ entry, scale }: { entry: DutyEntry; scale: number }) {
  return (
    <AutoLayout
      direction="horizontal"
      verticalAlignItems="center"
      spacing={s(8, scale)}
      padding={{ left: s(10, scale), right: s(12, scale), top: s(7, scale), bottom: s(7, scale) }}
      cornerRadius={s(6, scale)}
      fill={C.panel2}
      stroke={C.border}
      strokeWidth={1}
    >
      {entry.iconSrc
        ? <Image src={entry.iconSrc} width={s(ICON_SIZE, scale)} height={s(ICON_SIZE, scale)} cornerRadius={s(5, scale)} />
        : <AutoLayout width={s(ICON_SIZE, scale)} height={s(ICON_SIZE, scale)} cornerRadius={s(5, scale)} fill={C.border} verticalAlignItems="center" horizontalAlignItems="center">
            <Text fontSize={s(16, scale)} fill={C.accent2} fontWeight={700}>?</Text>
          </AutoLayout>
      }
      <Text fontSize={s(26, scale)} fill={C.text} fontWeight={700}>{entry.name || 'Unnamed'}</Text>
    </AutoLayout>
  )
}

function Widget() {
  const [imageSrc, setImageSrc] = useSyncedState<string>('imageSrc', '')
  const [imageSize, setImageSize] = useSyncedState<ImageSize>('imageSize', DEFAULT_IMAGE_SIZE)
  const [groups, setGroups] = useSyncedState<DutyGroup[]>('groups', [])
  const [schedule, setSchedule] = useSyncedState<DutySchedule>('schedule', {})
  const [scale, setScale] = useSyncedState<number>('scale', 1)
  const [, setDayTick] = useSyncedState<string>('dayTick', todayKey())

  useEffect(() => {
    const id = setTimeout(() => setDayTick(todayKey()), nextMidnightDelay())
    return () => clearTimeout(id)
  })

  const activeDay = todayKey()
  const activeEntries = schedule[activeDay] || []

  const openSettings = (): Promise<void> =>
    new Promise<void>((resolve) => {
      figma.showUI(__html__, { width: 620, height: 680, title: 'Duty Overlay Settings' })
      figma.ui.postMessage({ mode: 'settings', imageSrc, imageSize, groups, schedule, scale })
      figma.ui.onmessage = async (msg: IncomingMessage) => {
        if (msg.type === 'get-selection') {
          const sel = figma.currentPage.selection
          const nodeId = sel.length > 0 ? sel[0].id : ''
          figma.ui.postMessage({ type: 'selection-id', nodeId, iconSrc: await exportNodeIcon(nodeId) })
          return
        }
        if (msg.type === 'get-node-icon') {
          figma.ui.postMessage({
            type: 'node-icon',
            requestId: msg.requestId,
            nodeId: msg.nodeId,
            iconSrc: await exportNodeIcon(msg.nodeId),
          })
          return
        }
        if (msg.type === 'save-settings') {
          setImageSrc(msg.imageSrc || imageSrc)
          if (msg.imageSize && msg.imageSize.width > 0 && msg.imageSize.height > 0) setImageSize(msg.imageSize)
          if (typeof msg.scale === 'number' && msg.scale > 0 && msg.scale <= 200) setScale(msg.scale)
          const nextGroups = await normalizeGroupsAsync(msg.groups || [])
          setGroups(nextGroups)
          setSchedule(await normalizeScheduleAsync(msg.schedule || {}, nextGroups))
          setDayTick(todayKey())
        }
        figma.closePlugin()
        resolve()
      }
    })

  usePropertyMenu(
    [{ itemType: 'action', propertyName: 'settings', tooltip: 'Settings' }],
    ({ propertyName }) => {
      if (propertyName === 'settings') return openSettings()
    }
  )

  const photoH = s(W * ((imageSize && imageSize.height > 0 ? imageSize.height : DEFAULT_IMAGE_SIZE.height) / (imageSize && imageSize.width > 0 ? imageSize.width : DEFAULT_IMAGE_SIZE.width)), scale)

  return (
    <AutoLayout
      direction="vertical"
      width={s(W, scale)}
      padding={s(14, scale)}
      spacing={s(10, scale)}
      cornerRadius={s(8, scale)}
      fill={C.bg}
      stroke={C.border}
      strokeWidth={1}
    >
      <AutoLayout direction="horizontal" width="fill-parent" verticalAlignItems="center" spacing={s(10, scale)}>
        <AutoLayout direction="vertical" spacing={s(2, scale)} width="fill-parent">
          <Text fontSize={s(20, scale)} fill={C.accent2} fontWeight={700}>UDC Duty Overlay</Text>
          <Text fontSize={s(14, scale)} fill={C.muted}>{DAY_NAMES[Number(activeDay)] || 'Today'} duty</Text>
        </AutoLayout>
      </AutoLayout>

      <AutoLayout
        direction="horizontal"
        width="fill-parent"
        spacing={s(8, scale)}
        padding={s(10, scale)}
        cornerRadius={s(6, scale)}
        fill={C.panel}
        stroke={C.border}
        strokeWidth={1}
        wrap
      >
        {activeEntries.length > 0
          ? activeEntries.map((entry) => <DutyChip key={entry.id} entry={entry} scale={scale} />)
          : <Text fontSize={s(22, scale)} fill={C.muted} fontWeight={700}>No duty assigned for today</Text>
        }
      </AutoLayout>

      {imageSrc
        ? <Image src={imageSrc} width="fill-parent" height={photoH} cornerRadius={s(6, scale)} />
        : <AutoLayout
            width="fill-parent"
            height={photoH}
            cornerRadius={s(6, scale)}
            fill={C.panel}
            stroke={C.border}
            strokeWidth={1}
            verticalAlignItems="center"
            horizontalAlignItems="center"
          >
            <Text fontSize={s(22, scale)} fill={C.muted} fontWeight={700}>Open Settings and paste area photo</Text>
          </AutoLayout>
      }
    </AutoLayout>
  )
}

widget.register(Widget)
