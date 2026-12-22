import { mount } from 'svelte'
import App from './App.svelte'
import './app.css'
import { initPlatform } from './lib/platform'

const target = document.getElementById('app')!
try {
  await initPlatform()
  mount(App, { target })
} catch (error) {
  target.textContent = `yuzu cannot start: ${error}`
}
