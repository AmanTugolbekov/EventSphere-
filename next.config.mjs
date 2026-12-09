/** @type {import('next').NextConfig} */
const nextConfig = {
  // Самодостаточная сборка для Docker: образ получается без node_modules.
  output: 'standalone',
  // Схема нужна скриптам инициализации во время работы контейнера, но
  // импортов на неё нет — Next сам бы её в сборку не положил.
  outputFileTracingIncludes: {
    '/**': ['./lib/schema.sql'],
  },
  experimental: {
    // Помечает, что версия Next поднимается автоматически по уведомлениям
    // о найденных уязвимостях.
    agentUpgrade: 'security',
  },
};

export default nextConfig;
