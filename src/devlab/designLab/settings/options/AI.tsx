import React, { useState } from 'react'
import { IconChevronDown, IconChevronUp, IconEye, IconEyeOff } from '@tabler/icons-react'
import {
  DesignSwitch,
  DesignTextInput,
  ICON_TIERS,
  IconActionButton,
  NomiSegmented,
  NomiSelect,
  VendorLogoImage,
} from '../../../../design'
import { VENDOR_LOGOS } from '../../../../assets/vendor-logos'
import { enSettings, zhSettings } from '../../../../i18n/locales/settings'
import { Action, Group, Next, Row } from './Layout'
import { useOptions } from './optionsContext'

const MODELS = {
  text: ['Claude Opus 5.5', 'DeepSeek V4 Flash'],
  image: ['GPT Image 2.6 Sunburst', 'GPT Image 2.5 Sunburst'],
  video: ['Seedance 2.5', 'Seedance 2.0'],
  audio: ['Eleven Multilingual v2', 'MiniMax Speech'],
}
type Kind = keyof typeof MODELS
const kinds: Kind[] = ['text', 'image', 'video', 'audio']

function moved<T>(list: T[], index: number, offset: number) {
  const items = [...list]
  const dest = index + offset
  if (dest < 0 || dest >= items.length) return items
  ;[items[index], items[dest]] = [items[dest]!, items[index]!]
  return items
}

function Reorder({ index, count, move }: { index: number; count: number; move: (delta: number) => void }) {
  const { t } = useOptions()
  return (
    <>
      <IconActionButton
        className="size-7"
        aria-label={t('上移', 'Move up')}
        title={t('上移', 'Move up')}
        disabled={!index}
        onClick={() => move(-1)}
        icon={<IconChevronUp {...ICON_TIERS.tool} />}
      />
      <IconActionButton
        className="size-7"
        aria-label={t('下移', 'Move down')}
        title={t('下移', 'Move down')}
        disabled={index === count - 1}
        onClick={() => move(1)}
        icon={<IconChevronDown {...ICON_TIERS.tool} />}
      />
    </>
  )
}

function ModelBox() {
  const { en, scenario } = useOptions()
  const { modelBox } = (en ? enSettings : zhSettings).ai
  const [kind, setKind] = useState<Kind>('text')
  const [modelLists, setModelLists] = useState(MODELS)
  const [hidden, setHidden] = useState<string[]>(['DeepSeek V4 Flash'])
  const list = scenario === 'empty' ? [] : modelLists[kind]
  const visible = list.filter((name) => !hidden.includes(name))
  const invisible = list.filter((name) => hidden.includes(name))
  const setVisible = (name: string) => setHidden(hidden.filter((item) => item !== name))
  return (
    <>
      <NomiSegmented
        ariaLabel={modelBox.kindSwitch}
        density="compact"
        value={kind}
        onChange={(v) => setKind(v as Kind)}
        options={kinds.map((k) => ({
          value: k,
          label: modelBox.kind[k] + ' (' + (scenario === 'empty' ? 0 : modelLists[k].length) + ')',
        }))}
      />
      <Group title={modelBox.visibleGroup.replace('{{count}}', String(visible.length))}>
        {visible.map((name, index) => (
          <Row key={name} label={name} hint="APIMart">
            <Reorder
              index={index}
              count={visible.length}
              move={(delta) =>
                setModelLists({ ...modelLists, [kind]: [...moved(visible, index, delta), ...invisible] })
              }
            />
            <IconActionButton
              className="size-7"
              aria-label={modelBox.hide}
              title={modelBox.hide}
              onClick={() => setHidden([...hidden, name])}
              icon={<IconEye {...ICON_TIERS.tool} />}
            />
          </Row>
        ))}
        {visible.length === 0 && (
          <p className="px-4 text-caption text-nomi-ink-60">{en ? 'No visible models' : '没有显示的模型'}</p>
        )}
      </Group>
      {invisible.length > 0 && (
        <Group title={modelBox.hiddenGroup.replace('{{count}}', String(invisible.length))}>
          {invisible.map((name) => (
            <Row key={name} label={name}>
              <IconActionButton
                className="size-7"
                aria-label={modelBox.show}
                title={modelBox.show}
                onClick={() => setVisible(name)}
                icon={<IconEyeOff {...ICON_TIERS.tool} />}
              />
            </Row>
          ))}
        </Group>
      )}
    </>
  )
}

function ModelDefault({ kind }: { kind: 'image' | 'video' }) {
  const { en, scenario } = useOptions()
  const copy = (en ? enSettings : zhSettings).ai.defaultModels
  const retired = scenario === 'error' && kind === 'image'
  const [selected, setSelected] = useState(retired ? 'retired' : 'auto')
  const available = scenario !== 'empty'
  const recommended = MODELS[kind][0]!
  const options = [
    ...(retired && selected === 'retired'
      ? [{ value: 'retired', label: copy.retired.replace('{{model}}', recommended) }]
      : []),
    {
      value: 'auto',
      label: available ? copy.autoWithModel.replace('{{model}}', recommended) : copy.autoNone,
      ...(available ? { description: copy.autoStrongest } : {}),
      dividerAfter: true,
    },
    ...(available ? MODELS[kind].map((value) => ({ value, label: value })) : []),
  ]
  return (
    <Row label={copy[kind]} hint={kind === 'image' ? copy.imageSubtitle : copy.videoSubtitle}>
      <NomiSelect
        ariaLabel={copy.pickerLabel.replace('{{task}}', copy[kind])}
        options={options}
        value={selected}
        onChange={setSelected}
        searchable={available}
        disabled={!available}
        searchPlaceholder={copy.searchModels}
        dropdownAlign="end"
        className="!h-auto min-h-7 max-w-full !px-2 py-1 [&>span.truncate]:!whitespace-normal [&>span.truncate]:break-words [&>span.truncate]:text-left"
      />
      {selected === 'retired' && (
        <Action onClick={() => setSelected(recommended)}>{copy.switchTo.replace('{{model}}', recommended)}</Action>
      )}
    </Row>
  )
}

function UploadPolicy() {
  const { en, scenario, t } = useOptions()
  const { upload } = (en ? enSettings : zhSettings).ai
  const [minimize, setMinimize] = useState(true)
  const [ask, setAsk] = useState(true)
  const [address, setAddress] = useState('')
  const [token, setToken] = useState('')
  const [saved, setSaved] = useState(false)
  return (
    <Group title={upload.title}>
      <Row
        label={upload.channel.title}
        hint={scenario === 'empty' ? upload.channel.none : t('APIMart · 私有链接', 'APIMart · Private link')}
      />
      <Row label={upload.minimize}>
        <DesignSwitch
          aria-label={upload.minimize}
          checked={minimize}
          onChange={(e) => setMinimize(e.currentTarget.checked)}
        />
      </Row>
      <Row label={upload.anonymousPrompt}>
        <DesignSwitch
          aria-label={upload.anonymousPrompt}
          checked={ask}
          onChange={(e) => setAsk(e.currentTarget.checked)}
        />
      </Row>
      <details className="px-4 py-3 text-caption">
        <summary className="cursor-pointer font-medium">{t('自定义上传中转', 'Custom upload relay')}</summary>
        <p className="text-nomi-ink-60">{upload.customRelay.hint}</p>
        <div className="grid gap-3">
          <DesignTextInput
            size="sm"
            label={upload.customRelay.endpoint}
            placeholder={upload.customRelay.endpointPlaceholder}
            value={address}
            onChange={(e) => {
              setAddress(e.currentTarget.value)
              setSaved(false)
            }}
          />
          <DesignTextInput
            size="sm"
            type="password"
            autoComplete="off"
            label={upload.customRelay.token}
            placeholder={upload.customRelay.tokenPlaceholder}
            value={token}
            onChange={(e) => {
              setToken(e.currentTarget.value)
              setSaved(false)
            }}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Action
              disabled={!address}
              onClick={() => {
                setAddress('')
                setToken('')
                setSaved(false)
              }}
            >
              {upload.customRelay.clear}
            </Action>
            <Action primary disabled={!address.trim()} onClick={() => setSaved(true)}>
              {upload.customRelay.save}
            </Action>
          </div>
          {saved && (
            <span role="status" className="text-nomi-success-ink">
              {upload.customRelay.saved}
            </span>
          )}
        </div>
      </details>
    </Group>
  )
}

export function AI() {
  const { en, page, go, scenario, tabTo } = useOptions()
  const { ai } = en ? enSettings : zhSettings
  const [vendors, setVendors] = useState([
    { name: 'APIMart', logo: VENDOR_LOGOS.apimart },
    { name: 'KIE', logo: VENDOR_LOGOS.kie },
  ])
  if (page === 'model-box') return <ModelBox />
  return (
    <>
      <Group title={ai.defaultModels.title}>
        <ModelDefault kind="image" />
        <ModelDefault kind="video" />
        <p className="m-0 px-4 py-2 text-caption text-nomi-ink-60">{ai.defaultModels.hint}</p>
        {scenario === 'empty' && (
          <div className="flex justify-end px-4 py-2">
            <Action onClick={() => tabTo('models')}>{ai.defaultModels.connectProvider}</Action>
          </div>
        )}
      </Group>
      {scenario !== 'empty' && (
        <Group title={ai.vendorPreference.title}>
          {vendors.map((vendor, index) => (
            <Row
              key={vendor.name}
              label={vendor.name}
              leading={<VendorLogoImage src={vendor.logo} className="size-5 object-contain" />}
            >
              <Reorder
                index={index}
                count={vendors.length}
                move={(delta) => setVendors(moved(vendors, index, delta))}
              />
            </Row>
          ))}
        </Group>
      )}
      <Group>
        <Next
          label={ai.modelBox.title}
          hint={kinds
            .map((kind) => ai.modelBox.kind[kind] + ' ' + (scenario === 'empty' ? 0 : MODELS[kind].length))
            .join(' · ')}
          onClick={() => go('model-box', ai.modelBox.title)}
        />
      </Group>
      <UploadPolicy />
    </>
  )
}
