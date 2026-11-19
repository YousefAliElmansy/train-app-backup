export interface GetStationsDto {
    query?: string;
    language?: string;
}

export interface StationItemDto {
    id: string;
    code: string;
    name: string;
    city: string;
}

export interface GovernorateGroupDto {
    id: string;
    code: string;
    name: string;
    stations: StationItemDto[];
}

export interface GetStationsResponseDto {
    governorates: GovernorateGroupDto[];
}