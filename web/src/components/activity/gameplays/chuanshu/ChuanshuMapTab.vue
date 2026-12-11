<script setup lang="ts">
import type { TravelActivityDto, TravelCityDto } from '@/stores/travel'
import { computed } from 'vue'

const props = defineProps<{ activity: TravelActivityDto | null }>()

const cities = computed<TravelCityDto[]>(() => props.activity?.cities ?? [])
const discovered = computed(() => cities.value.filter(city => city.discovered).length)
const hiddenCities = computed(() => cities.value.filter(city => city.hidden))
const cardNames = (city: TravelCityDto) => city.cards.slice(0, 4).map(card => card.name)

function displayName(city: TravelCityDto) {
  return city.hidden && !city.discovered ? '？？？' : city.name
}

function initial(city: TravelCityDto) {
  return city.hidden && !city.discovered ? '?' : city.name.slice(0, 1)
}
</script>

<template>
  <div class="map">
    <header class="map__head">
      <div>
        <h3>四川游历地图</h3>
        <p>看看各地的发现状态与关联明信片。</p>
      </div>
      <div class="map__stat">
        <b>{{ discovered }}</b><i>/</i><span>{{ cities.length }} 已发现</span>
        <button type="button" class="map__refresh" disabled>
          刷新发现
        </button>
      </div>
    </header>

    <div class="cities">
      <article
        v-for="city in cities"
        :key="city.id"
        class="city"
        :class="{ 'city--found': city.discovered, 'city--hidden': city.hidden && !city.discovered }"
      >
        <div class="city__thumb">
          <span>{{ initial(city) }}</span>
        </div>
        <div class="city__body">
          <header class="city__head">
            <b>{{ displayName(city) }}</b>
            <span class="city__state">{{ city.discovered ? '已发现' : '未发现' }}</span>
          </header>
          <p class="city__desc">
            {{ city.hidden && !city.discovered ? '隐藏地点，首次到访后揭晓。' : city.desc }}
          </p>
          <p v-if="cardNames(city).length" class="city__cards">
            明信片：{{ cardNames(city).join('、') }}<span v-if="city.cards.length > 4">…</span>
          </p>
        </div>
      </article>
    </div>

    <footer v-if="hiddenCities.length" class="map__foot">
      另有 {{ hiddenCities.length }} 处隐藏地点，首次发现后显示。
    </footer>
  </div>
</template>

<style scoped>
.map {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.map__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.map__head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--ui-ink);
}
.map__head p {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--ui-muted);
}
.map__stat {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--ui-muted);
}
.map__stat b {
  font-size: 17px;
  font-weight: 700;
  color: var(--ui-ink);
}
.map__stat span {
  font-size: 12px;
}
.map__refresh {
  margin-left: 8px;
  padding: 5px 11px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  cursor: not-allowed;
}
.cities {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(258px, 1fr));
  gap: 10px;
}
.city {
  display: flex;
  gap: 10px;
  padding: 11px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}
.city:hover {
  transform: translateY(-2px);
  box-shadow: var(--ui-shadow-md);
}
.city--hidden {
  background: color-mix(in srgb, var(--ui-surface-soft) 62%, var(--ui-surface-solid));
  border-style: dashed;
}
.city__thumb {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  flex: none;
  border-radius: 10px;
  font-size: 17px;
  font-weight: 700;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.city--hidden .city__thumb {
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
}
.city__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.city__head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.city__head b {
  font-size: 13px;
  font-weight: 700;
  color: var(--ui-ink);
}
.city__state {
  font-size: 10.5px;
  color: var(--ui-subtle);
}
.city--found .city__state {
  color: var(--ui-primary);
}
.city__desc {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--ui-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.city__cards {
  margin: 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--ui-subtle);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.map__foot {
  padding: 2px 4px 6px;
  font-size: 11.5px;
  color: var(--ui-subtle);
}
</style>
