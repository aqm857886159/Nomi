import { type CSSProperties, type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../utils/cn'
import { NomiLogoMark } from './identity'

type NomiLoadingMarkProps = {
  size?: number
  className?: string
  label?: string
  /** 旁边已有文字说明加载态时传 true：只作视觉装饰（aria-hidden，不带 role="status" 与无障碍名），避免读屏重复念「加载中」。 */
  decorative?: boolean
}

/** 全仓唯一的加载动画。单独一个文件：引用它不等于用了品牌字标和助手形象。 */
export function NomiLoadingMark({ size = 18, className, label, decorative = false }: NomiLoadingMarkProps): JSX.Element {
  const { t } = useTranslation()
  const a11yProps = decorative
    ? { 'aria-hidden': true as const }
    : { 'aria-label': label ?? t('common.loading'), role: 'status' as const, 'aria-busy': true as const }
  return (
    <span
      className={cn(
        'nomi-loading-mark',
        'inline-grid place-items-center flex-none leading-none animate-spin motion-reduce:animate-none',
        className,
      )}
      {...a11yProps}
      style={{ '--nomi-loading-size': `${size}px`, width: `${size}px`, height: `${size}px` } as CSSProperties}
    >
      <NomiLogoMark size={size} className={cn('nomi-loading-mark__logo', 'block')} />
    </span>
  )
}
