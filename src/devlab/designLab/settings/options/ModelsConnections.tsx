import React, { useState } from 'react'
import {
  DesignButton,
  DesignCheckbox,
  DesignSwitch,
  DesignEmptyState,
  DesignTextInput,
  NomiSelect,
} from '../../../../design'
import { builtinVendorKeyOfKey } from '../../../../../electron/shared/builtinVendorIdentity'
import { KNOWN_VENDORS } from '../../../../config/knownVendors'
import { useTranslation } from 'react-i18next'
import { APIMART_MIRROR_DOMAINS } from '../../../../ui/onboarding/apimartConnectRoute'
import { Action, Group, Row } from './Layout'
import { useOptions } from './optionsContext'
import { Bar, Choose, Field, Fold, Intent, LinkRow, Logo, LONG_MODEL, MODEL_NAME, Search, Toggle } from './ModelsKit'

const names: Record<string, string> = {
  apimart: 'APIMart',
  kie: 'KIE',
  comfyui: 'ComfyUI',
  ollama: 'Ollama',
  codex: 'Codex',
  dreamina: 'Dreamina',
  antigravity: 'Antigravity',
  agnes: 'Agnes AI',
  modelscope: 'ModelScope',
  volcengine: 'Volcengine Ark',
  minimax: 'MiniMax',
  elevenlabs: 'ElevenLabs',
  meshy: 'Meshy',
  fal: 'fal',
  runway: 'Runway',
  runninghub: 'RunningHub',
  'volcengine-speech': 'Volcengine Speech',
  replicate: 'Replicate',
}
function OtherWays() {
  const { t, page } = useOptions()
  const [proxy, setProxy] = useState('')
  const custom = t('自定义', 'Custom')
  return (
    <>
      <Group title={t('内置平台', 'Platforms')}>
        <LinkRow
          page="builtin"
          label={t('更多内置平台', 'More built-in platforms')}
          hint={t('火山方舟、KIE、MiniMax、RunningHub 等', 'Volcengine, KIE, MiniMax, RunningHub and more')}
        />
      </Group>
      <Group title={t('本机与自定义', 'Local & custom')}>
        {['ollama', 'comfyui'].map((k) => (
          <LinkRow key={k} page={'local:' + k} label={names[k]} brand={k} />
        ))}
        <LinkRow page="instance" label={t('添加 ComfyUI 实例', 'Add a ComfyUI instance')} />
        <LinkRow page="custom" label={t('自定义 API', 'Custom API')} hint="OpenAI / Anthropic" />
        <LinkRow page="draft" label={t('直接写请求脚本', 'Write a request script')} />
      </Group>
      <Group title={t('数据源', 'Data sources')}>
        <LinkRow page="tikhub" label="TikHub" hint={t('解析视频分享链接', 'Parse shared video links')} />
      </Group>
      <Group title={t('网络与备份', 'Network & backup')}>
        <Fold label={t('模型代理', 'Model proxy')} open={page === 'network'}>
          <Choose
            label={t('代理模式', 'Proxy mode')}
            items={[t('跟随系统', 'System'), custom, t('直连', 'Direct')]}
            onChange={setProxy}
          />
          {proxy === custom && <Field label={t('代理地址', 'Proxy URL')} value="http://localhost:7890" />}
          <Bar>
            <Intent>{t('测试连通', 'Test connection')}</Intent>
          </Bar>
        </Fold>
        <Row label={t('模型目录配置', 'Model catalog configuration')}>
          <Intent>{t('导入', 'Import')}</Intent>
          <Intent>{t('导出', 'Export')}</Intent>
        </Row>
      </Group>
    </>
  )
}
function Directory() {
  const { t } = useOptions()
  const [q, setQ] = useState('')
  const items = [
    ...KNOWN_VENDORS.filter((v) => builtinVendorKeyOfKey(v.vendorKey) !== 'apimart').map((v) => v.vendorKey),
    'dreamina',
    'antigravity',
    'codex',
  ].filter((k) => (names[k] || k).toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <>
      <Search query={q} set={setQ} label={t('搜索内置平台', 'Search platforms')} />
      <Group title={t('内置平台', 'Built-in platforms')}>
        {items.map((k) => (
          <LinkRow
            key={k}
            page={(['codex', 'antigravity', 'dreamina'].includes(k) ? 'local:' : 'known:') + k}
            label={names[k] || k}
            brand={k === 'volcengine-speech' ? 'volcengine' : k}
          />
        ))}
        {!items.length && <DesignEmptyState density="inline" title={t('没有匹配的平台', 'No matching platforms')} />}
      </Group>
    </>
  )
}
function Apimart() {
  const { t, scenario, go } = useOptions()
  const { t: copy } = useTranslation()
  const [key, setKey] = useState('')
  const [notice, setNotice] = useState(false)
  return (
    <>
      <Group title="APIMart">
        <Row label={t('注册或登录', 'Register or sign in')} leading={<Logo id="apimart" />}>
          <Intent primary detail="apimart.ai">
            {t('打开官网', 'Open website')}
          </Intent>
        </Row>
        <Fold label={t('资费与支持的模型', 'Pricing & supported models')}>
          {['models', 'latest', 'savings', 'cost', 'refund'].map((key) => (
            <div key={key} className="text-caption text-nomi-ink-60">
              <strong className="text-nomi-ink">
                {copy('onboardingProviders.apimartConnect.fineprint.' + key + 'Heading', { total: 2 })}
              </strong>
              <p>
                {copy('onboardingProviders.apimartConnect.fineprint.' + key + 'Body', {
                  image: 1,
                  video: 1,
                  audio: 0,
                  text: 0,
                })}
              </p>
            </div>
          ))}
          <p className="text-caption text-nomi-ink-60">{copy('onboardingProviders.apimartConnect.fineprint.footer')}</p>
        </Fold>
        <Fold label={copy('onboardingProviders.apimartConnect.stepsHeading')}>
          {['signup', 'topup', 'createKey'].map((step) => (
            <Row
              key={step}
              label={copy('onboardingProviders.apimartConnect.steps.' + step + '.label')}
              hint={copy('onboardingProviders.apimartConnect.steps.' + step + '.hint')}
            />
          ))}
        </Fold>
        <Fold label={t('网站打不开', 'Website unavailable')}>
          {APIMART_MIRROR_DOMAINS.map((d) => (
            <Row key={d} label={d}>
              <Intent detail={d}>{t('打开', 'Open')}</Intent>
            </Row>
          ))}
          <LinkRow page="network" label={t('代理设置', 'Proxy settings')} />
        </Fold>
      </Group>
      <Group title={t('连接账户', 'Connect account')}>
        <Row label="API Key" hint={t('保存在系统钥匙串', 'Stored in the system keychain')}>
          <div className="flex min-w-0 max-w-full flex-wrap justify-end gap-2">
            <DesignTextInput
              className="min-w-0 flex-1"
              size="xs"
              type="password"
              placeholder="sk-…"
              aria-label="API Key"
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') setNotice(true)
              }}
            />
            <Action onClick={() => setKey('sk-lab-preview')}>{t('粘贴', 'Paste')}</Action>
          </div>
        </Row>
        <Bar>
          <Action primary disabled={!key} onClick={() => setNotice(true)}>
            {t('连接', 'Connect')}
          </Action>
        </Bar>
        {(notice || scenario === 'error') && (
          <>
            <p role="status" className="px-3 text-caption text-nomi-warning-ink">
              {t('此样本展示 Key 校验后的操作。', 'This sample shows the available actions after key verification.')}
            </p>
            <Bar>
              <Intent detail="apimart.ai/billing">{t('去充值', 'Top up')}</Intent>
              <Action onClick={() => setNotice(false)}>{t('重试', 'Retry')}</Action>
              <Action onClick={() => go('network', t('代理设置', 'Proxy settings'))}>
                {t('更改网络', 'Network settings')}
              </Action>
            </Bar>
          </>
        )}
      </Group>
    </>
  )
}
function LocalPage({ id }: { id: string }) {
  const { t, scenario } = useOptions()
  const [q, setQ] = useState('')
  const [checking, setChecking] = useState<'runtime' | 'template' | null>(null)
  const [detected, setDetected] = useState(false)
  React.useEffect(() => {
    if (!checking) return
    const timer = window.setTimeout(() => {
      setChecking(null)
      setDetected(checking === 'runtime')
    }, 1200)
    return () => window.clearTimeout(timer)
  }, [checking])
  const detect = (
    <DesignButton
      size="xs"
      variant="default"
      loading={checking === 'runtime' || scenario === 'loading'}
      onClick={() => setChecking('runtime')}
    >
      {t('重新检测', 'Detect again')}
    </DesignButton>
  )
  const actions: Record<string, string[]> = {
    dreamina: [
      t('安装 CLI', 'Install CLI'),
      t('打开授权页', 'Open authorization'),
      t('复制链接', 'Copy link'),
      t('取消', 'Cancel'),
      t('退出登录', 'Sign out'),
    ],
    ollama: [t('连接检测到的模型', 'Connect detected model'), t('断开模型', 'Disconnect model')],
    antigravity: [
      t('安装', 'Install'),
      t('复制登录命令', 'Copy sign-in command'),
      t('重新检测', 'Detect again'),
      t('停用', 'Disable'),
    ],
  }
  return (
    <>
      <Group>
        <Row label={names[id]} leading={<Logo id={id} />} hint={t('本机引擎', 'Local runtime')} />
        {id === 'codex' && <Toggle label={t('本地出图', 'Local image generation')} />}
        {(actions[id] || []).map((a) => (
          <Row key={a} label={a}>
            <Intent>{a}</Intent>
          </Row>
        ))}
        {id === 'ollama' && <Bar>{detect}</Bar>}
        {detected && (
          <p role="status" className="px-3 py-2 text-caption text-nomi-ink-60">
            {t('上次检测：刚刚', 'Last detected just now')}
          </p>
        )}
        {id === 'antigravity' && (
          <Fold label={t('详细信息', 'Details')}>
            <p className="text-caption">Antigravity CLI</p>
          </Fold>
        )}
        {id === 'comfyui' && (
          <>
            <Field label={t('服务地址', 'Server address')} value="http://localhost:8188" />
            <Toggle label={t('启用实例', 'Enable instance')} />
            <Bar>
              <Intent>{t('移除实例', 'Remove instance')}</Intent>
              {detect}
            </Bar>
          </>
        )}
      </Group>
      {id === 'comfyui' && (
        <Group title={t('模板与工作流', 'Templates & workflows')}>
          <Search label={t('搜索模板', 'Search templates')} query={q} set={setQ} />
          {'txt2img'.includes(q.toLowerCase()) && (
            <Fold label="txt2img">
              <Toggle label={t('启用模板', 'Enable template')} />
              <Bar>
                <DesignButton
                  size="xs"
                  variant="default"
                  loading={checking === 'template'}
                  onClick={() => setChecking('template')}
                >
                  {t('校验', 'Validate')}
                </DesignButton>
                {[t('复制', 'Copy'), t('下载', 'Download')].map((s) => (
                  <Intent key={s}>{s}</Intent>
                ))}
              </Bar>
            </Fold>
          )}
          <Fold label={t('导入自定义工作流', 'Import a custom workflow')}>
            <Field label={t('工作流 JSON', 'Workflow JSON')} />
            <Bar>
              <Intent>{t('选择文件', 'Choose file')}</Intent>
              <Intent>{t('导入', 'Import')}</Intent>
            </Bar>
          </Fold>
          <LinkRow
            page="workflow"
            label={t('工作流设置', 'Workflow settings')}
            hint={scenario === 'long' ? LONG_MODEL : 'txt2img'}
          />
        </Group>
      )}
    </>
  )
}
function Vendor({ id, known, focus }: { id: string; known: boolean; focus?: string }) {
  const { t, scenario, go } = useOptions()
  const [q, setQ] = useState('')
  const [types, setTypes] = useState<Record<string, string>>({})
  const [disabledModels, setDisabledModels] = useState<string[]>([])
  const [selecting, setSelecting] = useState(false)
  const [chosen, setChosen] = useState<string[]>([])
  const [deleted, setDeleted] = useState<string[]>([])
  const [confirm, setConfirm] = useState<string[]>([])
  const model = scenario === 'long' ? LONG_MODEL : MODEL_NAME
  const all = [model, 'Seedance 2.5']
  const items = ['Image', 'Video', 'Audio', 'Text']
  const modelRow = (name: string, initialKind: string) =>
    deleted.includes(name) || !name.toLowerCase().includes(q.toLowerCase()) ? null : (
      <React.Fragment key={name}>
        <LinkRow
          page={name === 'Seedance 2.5' ? 'model:video' : 'model'}
          label={name}
          title={t('模型详情', 'Model details')}
        />
        {selecting && (
          <Row label={t('选中以删除', 'Select for removal')}>
            <DesignCheckbox
              checked={chosen.includes(name)}
              aria-label={t('选择', 'Select') + ' ' + name}
              onChange={(e) =>
                setChosen(e.currentTarget.checked ? [...chosen, name] : chosen.filter((v) => v !== name))
              }
            />
          </Row>
        )}
        <Row label={t('启用模型', 'Enable model')}>
          <DesignSwitch
            aria-label={t('启用', 'Enable') + ' ' + name}
            checked={!disabledModels.includes(name)}
            onChange={(e) =>
              setDisabledModels(
                e.currentTarget.checked ? disabledModels.filter((v) => v !== name) : [...disabledModels, name],
              )
            }
          />
        </Row>
        <Row label={t('模型类型', 'Model type')}>
          <NomiSelect
            value={types[name] || initialKind}
            options={items.map((value) => ({ value, label: value }))}
            onChange={(kind) => setTypes({ ...types, [name]: kind })}
            ariaLabel={t('模型类型', 'Model type')}
          />
        </Row>
        <Bar>
          <Action onClick={() => go('script', t('请求脚本', 'Request script'))}>
            {t('请求脚本', 'Request script')}
          </Action>
          <Action onClick={() => setConfirm([name])}>{t('删除模型', 'Delete model')}</Action>
        </Bar>
      </React.Fragment>
    )
  return (
    <>
      <Group>
        <Row
          label={names[id] || id}
          leading={<Logo id={id === 'volcengine-speech' ? 'volcengine' : id} />}
          hint={t('模型连接', 'Model connection')}
        />
        <Field label="API Key" secret focus={focus === 'key'} />
        <Bar>
          <Intent>{t('更换密钥', 'Replace key')}</Intent>
          <Intent>{t('断开', 'Disconnect')}</Intent>
          <Intent primary>{t('保存', 'Save')}</Intent>
        </Bar>
        <Field
          label={t('连接地址', 'Base URL')}
          focus={focus === 'address'}
          value={builtinVendorKeyOfKey(id) === 'apimart' ? 'https://api.apimart.ai/v1' : 'https://' + id + '.example/v1'}
        />
        <Bar>
          <Intent>{t('前往注册', 'Register with provider')}</Intent>
        </Bar>
      </Group>
      <Group title={t('模型清单', 'Model catalog')}>
        <LinkRow page="picker" label={t('添加其他模型', 'Add another model')} />
        {scenario === 'error' && <LinkRow page="verify" label={t('继续处理待定模型', 'Continue pending models')} />}
        <Fold label={t('显示全部模型', 'Show all models')} open={!known}>
          <Search query={q} set={setQ} label={t('搜索模型', 'Search models')} />
          <Bar>
            <Action onClick={() => setDisabledModels([])}>{t('全部启用', 'Enable all')}</Action>
            <Action onClick={() => setDisabledModels(all)}>{t('全部停用', 'Disable all')}</Action>
            <Action
              onClick={() => {
                setSelecting(!selecting)
                setChosen([])
              }}
            >
              {t('多选', 'Select multiple')}
            </Action>
            {selecting && (
              <Action disabled={!chosen.length} onClick={() => setConfirm(chosen)}>
                {t('批量删除', 'Delete selected')}
              </Action>
            )}
          </Bar>
          {modelRow(model, 'Image')}
          <Fold label={t('视频 · 更多模型', 'Video · more models')}>{modelRow('Seedance 2.5', 'Video')}</Fold>
          {confirm.length > 0 && (
            <Row label={t('删除选中模型？', 'Remove selected models?')} hint={confirm.join(' · ')}>
              <Action onClick={() => setConfirm([])}>{t('取消', 'Cancel')}</Action>
              <Action
                onClick={() => {
                  setDeleted([...deleted, ...confirm])
                  setConfirm([])
                  setChosen([])
                }}
              >
                {t('删除', 'Remove')}
              </Action>
            </Row>
          )}
        </Fold>
      </Group>
      {!known && (
        <Group>
          <Fold label={t('移除连接', 'Remove connection')}>
            <Intent>{t('删除服务商', 'Delete provider')}</Intent>
          </Fold>
        </Group>
      )}
    </>
  )
}
export function ConnectionPages() {
  const { page, t, back } = useOptions()
  if (page === 'builtin') return <Directory />
  if (page === 'ways' || page === 'network') return <OtherWays />
  if (page === 'connect') return <Apimart />
  if (page === 'draft') return <DraftEntry />
  if (page.startsWith('local:')) return <LocalPage id={page.slice(6)} />
  if (page.startsWith('vendor:') || page.startsWith('known:'))
    return <Vendor id={page.split(':')[1]} focus={page.split(':')[2]} known={page.startsWith('known:')} />
  if (page === 'disconnect')
    return (
      <Group>
        <Row
          label={t('断开 APIMart？', 'Disconnect APIMart?')}
          hint={t('移除这条连接使用的密钥。', 'Remove the key used by this connection.')}
        />
        <Bar>
          <Action onClick={back}>{t('取消', 'Cancel')}</Action>
          <Intent>{t('断开连接', 'Disconnect')}</Intent>
        </Bar>
      </Group>
    )
  if (page === 'tikhub') return <TikHub />
  return (
    <Group>
      <Field
        label={t('连接地址', 'Connection address')}
        value={page === 'instance' ? 'http://localhost:8188' : 'https://api.apimart.ai/v1'}
      />
      <Bar>
        <Action onClick={back}>{t('取消', 'Cancel')}</Action>
        <Intent primary>{t('保存', 'Save')}</Intent>
      </Bar>
    </Group>
  )
}

function DraftEntry() {
  const { t, go, back } = useOptions()
  const [noKey, setNoKey] = useState(false)
  const [kind, setKind] = useState('Image')
  return (
    <Group title={t('创建脚本草稿', 'Create script draft')}>
      <Field label={t('服务商名称', 'Provider name')} />
      <Field label="Base URL" />
      <Row label={t('无需密钥', 'No key required')}>
        <DesignCheckbox
          aria-label={t('无需密钥', 'No key required')}
          checked={noKey}
          onChange={(e) => setNoKey(e.currentTarget.checked)}
        />
      </Row>
      {!noKey && <Field label="API Key" secret />}
      <Field label="Model ID" />
      <Row label={t('模型类型', 'Model type')}>
        <NomiSelect
          value={kind}
          onChange={setKind}
          ariaLabel={t('模型类型', 'Model type')}
          options={['Image', 'Video', 'Audio', 'Text'].map((value) => ({ value, label: value }))}
        />
      </Row>
      <Bar>
        <Action onClick={back}>{t('取消', 'Cancel')}</Action>
        <Action primary onClick={() => go('script', t('请求脚本', 'Request script'))}>
          {t('继续编写脚本', 'Continue to script')}
        </Action>
      </Bar>
    </Group>
  )
}

function TikHub() {
  const { t, scenario } = useOptions()
  const [connected, setConnected] = useState(scenario !== 'empty')
  const [editing, setEditing] = useState(!connected)
  const [confirm, setConfirm] = useState(false)
  const [key, setKey] = useState('')
  return (
    <Group title="TikHub">
      <Row label="API Key" hint={connected ? '•••• 4d7c' : t('未连接', 'Not connected')}>
        <Intent>{t('获取 Key', 'Get key')}</Intent>
      </Row>
      {editing ? (
        <>
          <Row label={t('输入密钥', 'Enter API key')}>
            <DesignTextInput
              type="password"
              size="xs"
              aria-label="API Key"
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.currentTarget.value)}
            />
          </Row>
          <Bar>
            <Action
              onClick={() => {
                setKey('')
                setEditing(false)
              }}
            >
              {t('取消', 'Cancel')}
            </Action>
            <Action
              primary
              disabled={!key.trim()}
              onClick={() => {
                setKey('')
                setConnected(true)
                setEditing(false)
              }}
            >
              {t('保存', 'Save')}
            </Action>
          </Bar>
        </>
      ) : (
        <Bar>
          <Action onClick={() => setEditing(true)}>{connected ? t('更换', 'Replace') : t('接入', 'Connect')}</Action>
          {connected && <Action onClick={() => setConfirm(true)}>{t('断开', 'Disconnect')}</Action>}
        </Bar>
      )}
      {confirm && (
        <Row label={t('断开 TikHub？', 'Disconnect TikHub?')}>
          <Action onClick={() => setConfirm(false)}>{t('取消', 'Cancel')}</Action>
          <Action
            onClick={() => {
              setConfirm(false)
              setConnected(false)
              setEditing(true)
            }}
          >
            {t('确定断开', 'Confirm disconnect')}
          </Action>
        </Row>
      )}
      <Fold label={t('线路设置', 'Routing')}>
        <Choose label={t('选择线路', 'Route')} items={[t('自动', 'Auto'), 'api.tikhub.io', 'api.tikhub.dev']} />
      </Fold>
    </Group>
  )
}
