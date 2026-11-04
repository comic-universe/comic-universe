import { WindowDefinition } from '@pablovsouza/react-window-manager'
import { PluginsWindow, PluginsWindowProps } from './PluginsWindow'

export const pluginsWindowDefinition: WindowDefinition<PluginsWindowProps> = {
  component: PluginsWindow,
  windowProps: {
    title: 'Plugins',
    overlay: true,
    unique: true,
    closeable: false,
    minimizable: false,
    maximizable: false,
    resizable: false,
    movable: false,
    titleBar: false,
    contentClassName: 'h-full w-full overflow-y-auto overscroll-none'
  },
  initialStatus: ({ isMobile }) =>
    isMobile
      ? {
          startPosition: 'topLeft',
          positionAnchor: 'startPosition',
          width: '100%',
          height: '100%'
        }
      : {
          startPosition: 'center',
          positionAnchor: 'startPosition',
          width: '56%',
          height: '78%'
        }
}
