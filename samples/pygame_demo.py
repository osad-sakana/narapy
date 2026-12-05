import math
import random

import pygame

# pygame の動作確認用サンプル。矢印キー/WASD で緑の四角を動かし、赤い玉を避けて黄色いコインを集める。
# マウスクリックで火花、スペースで一時停止、R でリセット。

WIDTH, HEIGHT = 640, 420
FPS = 60

pygame.init()
screen = pygame.display.set_mode((WIDTH, HEIGHT))
pygame.display.set_caption("pygame デモ")
clock = pygame.time.Clock()
font = pygame.font.Font(None, 28)
big_font = pygame.font.Font(None, 56)


class Ball:
    def __init__(self):
        self.radius = random.randint(10, 18)
        self.pos = pygame.Vector2(random.randint(40, WIDTH - 40), random.randint(40, HEIGHT - 40))
        angle = random.uniform(0, math.tau)
        self.vel = pygame.Vector2(math.cos(angle), math.sin(angle)) * random.uniform(2, 4)

    def update(self):
        self.pos += self.vel
        if not self.radius <= self.pos.x <= WIDTH - self.radius:
            self.vel.x *= -1
        if not self.radius <= self.pos.y <= HEIGHT - self.radius:
            self.vel.y *= -1

    def draw(self, surface):
        pygame.draw.circle(surface, (220, 60, 60), self.pos, self.radius)
        pygame.draw.circle(surface, (255, 150, 150), self.pos - (4, 4), self.radius // 3)


def make_background():
    surface = pygame.Surface((WIDTH, HEIGHT))
    for y in range(HEIGHT):
        shade = 20 + y * 40 // HEIGHT
        pygame.draw.line(surface, (shade, shade, shade + 30), (0, y), (WIDTH, y))
    return surface


def new_coin():
    return pygame.Rect(random.randint(20, WIDTH - 40), random.randint(50, HEIGHT - 40), 20, 20)


def reset():
    return pygame.Rect(WIDTH // 2, HEIGHT // 2, 30, 30), [Ball() for _ in range(5)], new_coin(), 0, []


background = make_background()
player, balls, coin, score, sparks = reset()
paused = False
game_over = False

running = True
while running:
    for event in pygame.event.get():
        if event.type == pygame.QUIT:
            running = False
        elif event.type == pygame.KEYDOWN:
            if event.key == pygame.K_SPACE:
                paused = not paused
            elif event.key == pygame.K_r:
                player, balls, coin, score, sparks = reset()
                game_over = False
        elif event.type == pygame.MOUSEBUTTONDOWN:
            for _ in range(20):
                angle = random.uniform(0, math.tau)
                speed = random.uniform(1, 4)
                sparks.append([pygame.Vector2(event.pos), pygame.Vector2(math.cos(angle), math.sin(angle)) * speed, 30])

    if not paused and not game_over:
        keys = pygame.key.get_pressed()
        dx = (keys[pygame.K_RIGHT] or keys[pygame.K_d]) - (keys[pygame.K_LEFT] or keys[pygame.K_a])
        dy = (keys[pygame.K_DOWN] or keys[pygame.K_s]) - (keys[pygame.K_UP] or keys[pygame.K_w])
        player.move_ip(dx * 5, dy * 5)
        player.clamp_ip(screen.get_rect())

        for ball in balls:
            ball.update()
            if player.inflate(-6, -6).collidepoint(ball.pos) or math.dist(player.center, ball.pos) < ball.radius + 12:
                game_over = True

        if player.colliderect(coin):
            score += 1
            coin = new_coin()
            if score % 3 == 0:
                balls.append(Ball())

        sparks = [[p, v, life - 1] for p, v, life in sparks if life > 0]
        for spark in sparks:
            spark[0] += spark[1]

    screen.blit(background, (0, 0))
    pygame.draw.rect(screen, (240, 200, 40), coin, border_radius=10)
    pygame.draw.rect(screen, (60, 200, 100), player, border_radius=6)
    pygame.draw.rect(screen, (200, 255, 220), player, width=2, border_radius=6)
    for ball in balls:
        ball.draw(screen)
    for pos, _, life in sparks:
        pygame.draw.circle(screen, (255, 255, 120), pos, max(1, life // 8))

    screen.blit(font.render(f"Score: {score}   Balls: {len(balls)}   FPS: {clock.get_fps():.0f}", True, (230, 230, 230)), (10, 8))
    if paused or game_over:
        overlay = pygame.Surface((WIDTH, HEIGHT), pygame.SRCALPHA)
        overlay.fill((0, 0, 0, 140))
        screen.blit(overlay, (0, 0))
        title = big_font.render("GAME OVER" if game_over else "PAUSED", True, (255, 255, 255))
        screen.blit(title, title.get_rect(center=(WIDTH // 2, HEIGHT // 2 - 10)))
        hint = font.render("R: reset   Space: pause", True, (200, 200, 200))
        screen.blit(hint, hint.get_rect(center=(WIDTH // 2, HEIGHT // 2 + 30)))

    pygame.display.flip()
    clock.tick(FPS)

pygame.quit()
