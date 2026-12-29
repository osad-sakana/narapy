// 規則どうしが重なっても、ありふれた初心者のプログラムと公式の例が実行不可にならないことを守る
import { beforeAll, describe, expect, it } from 'vitest'
import type { PyodideInterface } from 'pyodide'
import { checkSource, loadRulesPython } from './rulesTestHarness'

let py: PyodideInterface

beforeAll(async () => {
  py = await loadRulesPython()
}, 60_000)

const PROGRAMS: readonly (readonly [string, string])[] = [
  ['turtle のキー操作', `import turtle

step = 10
screen = turtle.Screen()
player = turtle.Turtle()


def move_up():
    player.sety(player.ycor() + step)


def quit_game():
    global step
    step = 0
    screen.bye()


screen.onkey(move_up, "Up")
screen.onkey(quit_game, "q")
screen.listen()
screen.mainloop()
`],
  ['tkinter のボタン', `import tkinter as tk

count = 0
root = tk.Tk()
label = tk.Label(root, text="0")


def add():
    global count
    count += 1
    label.config(text=str(count))


tk.Button(root, text="+1", command=add).pack()
label.pack()
root.mainloop()
`],
  ['pygame のループ', `import pygame


def main():
    pygame.init()
    screen = pygame.display.set_mode((400, 300))
    clock = pygame.time.Clock()
    is_running = True
    while is_running:
        for event in pygame.event.get():
            if event.type == pygame.QUIT:
                is_running = False
            elif event.type == pygame.KEYDOWN:
                if event.key == pygame.K_q:
                    is_running = False
        screen.fill((0, 0, 0))
        pygame.display.flip()
        clock.tick(60)
    pygame.quit()


if __name__ == "__main__":
    main()
`],
  ['三目並べ', `board = [" "] * 9
player = "O"


def show():
    for row in range(3):
        print("|".join(board[row * 3:row * 3 + 3]))


def has_won(mark):
    lines = [(0, 1, 2), (3, 4, 5), (6, 7, 8), (0, 4, 8), (2, 4, 6)]
    for a, b, c in lines:
        if board[a] == board[b] == board[c] == mark:
            return True
    return False


for turn in range(9):
    show()
    position = int(input())
    board[position] = player
    if has_won(player):
        print(player, "の勝ち")
        break
    player = "X" if player == "O" else "O"
`],
  ['最小の約数と線形探索', `def smallest_divisor(n):
    for d in range(2, n + 1):
        if n % d == 0:
            return d


def find(items, target):
    for index, item in enumerate(items):
        if item == target:
            return index
    return -1


print(smallest_divisor(15), find([1, 2], 2))
`],
  ['クラスと reset', `class Player:
    def __init__(self, name):
        self.name = name
        self.reset()

    def reset(self):
        self.hp = 100

    @property
    def label(self):
        return f"{self.name}: {self.hp}"

    @label.setter
    def label(self, value):
        self.name = value


print(Player("a").label)
`],
  ['remove してすぐ抜ける', `items = ["a", "b"]
for item in items:
    if item == "a":
        items.remove(item)
        break
print(items)
`],
]

describe('初心者のプログラム', () => {
  it.each(PROGRAMS)('%s は違反にならない', (_label, source) => {
    expect(checkSource(py, source).filter(d => d.severity === 'error')).toEqual([])
  })
})
