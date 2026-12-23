// Öffentliche Schnittstelle des Unterkunfts-Moduls. Siehe README.md in diesem Ordner.
export {configureHotels, hotelsEnabled, serpUsage, searchesLeft, hotelSearch, cachedHotelSearch} from './serpapi.js';
export {KINDS, searchStays, filterStays, normalizeStay, staySearchParams, nightsBetween, googleHotelsLink} from './stays.js';
export {combineTrip, localTransfer} from './combine.js';
export {planHoliday, dateWindows, spread} from './holiday.js';
export {HOTEL_SETTINGS, applyHotelSettings} from './settings.js';
