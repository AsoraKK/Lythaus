//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/json_object.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'read_rewards_year200_response.g.dart';

/// ReadRewardsYear200Response
///
/// Properties:
/// * [year]
/// * [months]
/// * [savings]
/// * [verifiedReceipts]
@BuiltValue()
abstract class ReadRewardsYear200Response implements Built<ReadRewardsYear200Response, ReadRewardsYear200ResponseBuilder> {
  @BuiltValueField(wireName: r'year')
  int get year;

  @BuiltValueField(wireName: r'months')
  BuiltList<JsonObject> get months;

  @BuiltValueField(wireName: r'savings')
  BuiltList<JsonObject> get savings;

  @BuiltValueField(wireName: r'verifiedReceipts')
  int get verifiedReceipts;

  ReadRewardsYear200Response._();

  factory ReadRewardsYear200Response([void updates(ReadRewardsYear200ResponseBuilder b)]) = _$ReadRewardsYear200Response;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ReadRewardsYear200ResponseBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ReadRewardsYear200Response> get serializer => _$ReadRewardsYear200ResponseSerializer();
}

class _$ReadRewardsYear200ResponseSerializer implements PrimitiveSerializer<ReadRewardsYear200Response> {
  @override
  final Iterable<Type> types = const [ReadRewardsYear200Response, _$ReadRewardsYear200Response];

  @override
  final String wireName = r'ReadRewardsYear200Response';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ReadRewardsYear200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'year';
    yield serializers.serialize(
      object.year,
      specifiedType: const FullType(int),
    );
    yield r'months';
    yield serializers.serialize(
      object.months,
      specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
    );
    yield r'savings';
    yield serializers.serialize(
      object.savings,
      specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
    );
    yield r'verifiedReceipts';
    yield serializers.serialize(
      object.verifiedReceipts,
      specifiedType: const FullType(int),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ReadRewardsYear200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ReadRewardsYear200ResponseBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'year':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.year = valueDes;
          break;
        case r'months':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
          ) as BuiltList<JsonObject>;
          result.months.replace(valueDes);
          break;
        case r'savings':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
          ) as BuiltList<JsonObject>;
          result.savings.replace(valueDes);
          break;
        case r'verifiedReceipts':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.verifiedReceipts = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ReadRewardsYear200Response deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ReadRewardsYear200ResponseBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}
