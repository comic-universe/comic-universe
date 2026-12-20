import type {
  WindowDefinition,
  WindowDefinitionResolveContext,
  WindowRegistry
} from '@pablovsouza/react-window-manager'
import { cn, isCoarsePointer } from 'utils'
import { aboutWindowDefinition } from './AboutWindow'
import { loginWindowDefinition } from './LoginWindow'
import { pluginsWindowDefinition } from './PluginsWindow'
import { registerWindowDefinition } from './RegisterWindow'
import { searchContentWindowDefinition } from './SearchContentWindow'

const resolve = <T,>(value: T | ((context: WindowDefinitionResolveContext) => T), context: WindowDefinitionResolveContext) =>
  typeof value === 'function' ? (value as (context: WindowDefinitionResolveContext) => T)(context) : value

/**
 * On touch screens every window opens as a full-screen sheet (the definitions' mobile layout,
 * at any width) with an opaque frame: desktop windows are frosted glass, which needs the
 * backdrop blur that Android drops for performance.
 */
const asTouchSheet = <TProps extends Record<string, unknown>>(definition: WindowDefinition<TProps>): WindowDefinition<TProps> => {
  if (!isCoarsePointer) return definition
  const touchContext = (context: WindowDefinitionResolveContext) => ({ ...context, isMobile: true })

  return {
    ...definition,
    windowProps: (context) => {
      const props = resolve(definition.windowProps, touchContext(context)) ?? {}
      return {
        ...props,
        className: cn(props.className, 'rounded-none border-0 bg-white shadow-none dark:bg-[#090b14]'),
        // The portal wrapper between the frame and the window component has no height, so
        // window roots using h-full/min-h-full would stop short of the screen.
        contentClassName: cn(props.contentClassName, '[&>div]:h-full')
      }
    },
    initialStatus: (context) => resolve(definition.initialStatus, touchContext(context)) ?? {}
  }
}

export const windowRegistry: WindowRegistry = {
  AboutWindow: asTouchSheet(aboutWindowDefinition),
  LoginWindow: asTouchSheet(loginWindowDefinition),
  PluginsWindow: asTouchSheet(pluginsWindowDefinition),
  RegisterWindow: asTouchSheet(registerWindowDefinition),
  SearchContentWindow: asTouchSheet(searchContentWindowDefinition)
}
