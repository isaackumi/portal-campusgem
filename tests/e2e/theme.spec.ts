import { expect, test } from '@playwright/test'

type ThemeProbe = Window & { themeEvents?: number; themeWrites?: number }

test.use({ colorScheme: 'light' })

test('tabs apply new theme preferences without writing them back', async ({ page, context }) => {
  const observer = await context.newPage()
  await observer.addInitScript(() => {
    const probe = Object.assign(window, { themeEvents: 0, themeWrites: 0 })
    window.addEventListener('storage', (event) => {
      if (event.key === 'theme') probe.themeEvents++
    })
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key === 'theme') probe.themeWrites++
      setItem.call(this, key, value)
    }
  })

  await Promise.all([page.goto('/auth'), observer.goto('/auth')])
  // Use the menu once to make sure the receiving tab has finished hydrating.
  await observer.getByRole('button', { name: 'Theme', exact: true }).click()
  await observer.getByRole('menuitem', { name: 'System default' }).click()
  await observer.evaluate(() => { (window as ThemeProbe).themeWrites = 0 })

  await page.evaluate(() => {
    localStorage.setItem('theme', 'dark')
    localStorage.setItem('theme', 'light')
  })
  await expect.poll(() => observer.evaluate(() => (window as ThemeProbe).themeEvents)).toBe(2)
  await expect(observer.locator('html.light')).toHaveCount(1)
  expect(await observer.evaluate(() => (window as ThemeProbe).themeWrites)).toBe(0)
})
