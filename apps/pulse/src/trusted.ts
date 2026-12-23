import type { PulsePlugin } from '@pulse/sdk'
import { report } from '../../../extensions/availability-report/index'

// A deployment maintainer reviews source and pins it at build time. The administrator
// must additionally enable each entry before Cordis activates its effects.
export const reviewedExtensions: PulsePlugin[] = [report]
