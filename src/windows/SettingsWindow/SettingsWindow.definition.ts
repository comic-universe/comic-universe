import { WindowDefinition } from '@pablovsouza/react-window-manager'
import { SettingsWindow, SettingsWindowProps } from './SettingsWindow'

export const settingsWindowDefinition: WindowDefinition<SettingsWindowProps> = {
  component: SettingsWindow,
  windowProps: {
    title: 'Settings',
    overlay: true,
    unique: true,
    closeable: false,
    minimizable: false,
    maximizable: false,
    resizable: false,
    movable: false,
    titleBar: false,
    contentClassName: 'h-full w-full'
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
          width: '64%',
          height: '80%'
        }
}
