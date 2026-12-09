/// <reference types="vite/client" />
import type { OnePadApi } from '../../shared/types'

declare global {
  interface Window {
    onepad: OnePadApi
  }
}
