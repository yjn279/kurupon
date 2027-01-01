// iPhone の通しの試験の代役（APP_STANDIN=1）。Web の代役を、端末の保存先と番号の作り方だけ替えて使う
import 'expo-sqlite/localStorage/install'
import { uuid } from 'expo'
import { standin } from './platform.web.ts'

export const platform = standin(() => uuid.v4())
