import { WindowDefinition } from '@pablovsouza/react-window-manager'
import { AboutWindow, AboutWindowProps } from './AboutWindow'

export const aboutWindowDefinition: WindowDefinition<AboutWindowProps> = {
  component: AboutWindow,
  windowProps: {
    title: 'About',
    overlay: true,
    unique: true,
    closeable: false,
    minimizable: false,
    maximizable: false,
    resizable: false,
    movable: false,
    titleBar: false,
    contentClassName: 'h-full w-full overflow-hidden'
  },
  initialStatus: ({ isMobile }) =>
    isMobile
      ? { startPosition: 'topLeft', positionAnchor: 'startPosition', width: '100%', height: '100%' }
      : { startPosition: 'center', positionAnchor: 'startPosition', width: '32rem', height: '34rem' }
}
